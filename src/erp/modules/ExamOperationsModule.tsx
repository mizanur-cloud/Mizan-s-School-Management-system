import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Grid,
  Plus,
  Printer,
  Radio,
  Shuffle,
  Trash2,
} from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { AppState } from '../../services/storage';
import { resolveLiveSlotStatus } from '../../services/livePeriodClock';
import { formatNum, tr } from '../i18n';
import { exportElementsToPdf, exportRowsToPdf, exportRowsToWord } from '../services/erpExportService';
import {
  ErpLanguage,
  ExamRecord,
  ExamRoomConfig,
  ExamRoutineEntry,
  ExamRoutineRecord,
  SchoolProfile,
  SeatAllocationItem,
  SeatPlanRecord,
  StudentRecord,
} from '../types';

function parseTimeMinutes(t: string): number | null {
  const m = t.trim().toUpperCase().match(/^(\d{1,2})[:.](\d{2})(?:\s*(AM|PM))?$/);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const mer = m[3];
  if (mer) {
    if (h === 12) h = 0;
    if (mer === 'PM') h += 12;
  }
  return h * 60 + min;
}

/* ------------------------------------------------------------------ */
/* 1. EXAM ROUTINE MODULE                                             */
/* ------------------------------------------------------------------ */
interface ExamRoutineModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  exams: ExamRecord[];
  examRoutines: ExamRoutineRecord[];
  academicYear: string;
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const ExamRoutineModule: React.FC<ExamRoutineModuleProps> = ({
  lang,
  profile,
  exams,
  examRoutines,
  academicYear,
  onChanged,
  onNotice,
}) => {
  const [selectedExamId, setSelectedExamId] = useState(exams[0]?.id || '');
  const activeExam = exams.find(e => e.id === selectedExamId) || exams[0];

  const existingRoutine = useMemo(
    () => examRoutines.find(r => r.examId === (activeExam?.id || '')),
    [examRoutines, activeExam]
  );

  const [entries, setEntries] = useState<ExamRoutineEntry[]>(() => existingRoutine?.entries || []);
  const [form, setForm] = useState<Omit<ExamRoutineEntry, 'id'>>({
    date: new Date().toISOString().slice(0, 10),
    startTime: '10:00 AM',
    endTime: '01:00 PM',
    durationMinutes: 180,
    className: activeExam?.className || 'Class 6',
    subjectName: activeExam?.subjects[0]?.subjectName || 'Bangla',
    room: 'Room 101',
  });

  const printRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setEntries(existingRoutine?.entries || []);
    if (activeExam) {
      setForm(prev => ({
        ...prev,
        className: activeExam.className,
        subjectName: activeExam.subjects[0]?.subjectName || prev.subjectName,
      }));
    }
  }, [existingRoutine, activeExam]);

  const overlaps = useMemo(() => {
    const conflicts: { a: string; b: string; reason: string }[] = [];
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const A = entries[i];
        const B = entries[j];
        if (A.date !== B.date) continue;
        const aS = parseTimeMinutes(A.startTime);
        const aE = parseTimeMinutes(A.endTime);
        const bS = parseTimeMinutes(B.startTime);
        const bE = parseTimeMinutes(B.endTime);
        const timeOverlap =
          aS !== null && aE !== null && bS !== null && bE !== null
            ? aS < bE && bS < aE
            : A.startTime === B.startTime;
        if (!timeOverlap) continue;
        if (A.className === B.className) {
          conflicts.push({
            a: A.id,
            b: B.id,
            reason: tr(
              lang,
              `${A.date}: ${A.className} এর ${A.subjectName} ও ${B.subjectName} একই সময়ে পড়েছে`,
              `${A.date}: ${A.className} has overlapping ${A.subjectName} & ${B.subjectName}`
            ),
          });
        } else if (A.room && B.room && A.room.trim().toLowerCase() === B.room.trim().toLowerCase()) {
          conflicts.push({
            a: A.id,
            b: B.id,
            reason: tr(
              lang,
              `${A.date}: ${A.room} কক্ষে ${A.className} ও ${B.className} একই সময়ে পড়েছে`,
              `${A.date}: Room ${A.room} double-booked for ${A.className} & ${B.className}`
            ),
          });
        }
      }
    }
    return conflicts;
  }, [entries, lang]);

  const handleAddEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const sM = parseTimeMinutes(form.startTime);
    const eM = parseTimeMinutes(form.endTime);
    const dur = sM !== null && eM !== null && eM > sM ? eM - sM : form.durationMinutes;
    const item: ExamRoutineEntry = {
      ...form,
      durationMinutes: dur,
      id: `exr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    };
    setEntries(prev =>
      [...prev, item].sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
    );
  };

  const handleAutoPopulateFromExam = () => {
    if (!activeExam) return;
    const baseDate = new Date(activeExam.startDate || new Date().toISOString().slice(0, 10));
    const generated: ExamRoutineEntry[] = activeExam.subjects.map((sub, idx) => {
      const d = new Date(baseDate);
      d.setDate(baseDate.getDate() + idx * 2);
      return {
        id: `exr-${Date.now()}-${idx}`,
        date: d.toISOString().slice(0, 10),
        startTime: '10:00 AM',
        endTime: '01:00 PM',
        durationMinutes: 180,
        className: activeExam.className,
        subjectName: sub.subjectName,
        room: `Hall-${(idx % 3) + 1}`,
      };
    });
    setEntries(generated);
    onNotice(tr(lang, 'পরীক্ষার বিষয় অনুযায়ী খসড়া রুটিন তৈরি হয়েছে।', 'Draft exam schedule populated from subjects.'));
  };

  const handleSave = async () => {
    if (!activeExam) {
      onNotice(tr(lang, 'প্রথমে পরীক্ষা মডিউল থেকে একটি পরীক্ষা তৈরি করুন।', 'Create an examination first.'));
      return;
    }
    const record: ExamRoutineRecord = {
      id: existingRoutine?.id || `routine-${activeExam.id}`,
      examId: activeExam.id,
      examName: activeExam.name,
      academicYear: activeExam.academicYear || academicYear,
      entries,
      updatedAt: new Date().toISOString(),
    };
    await erpDb.examRoutines.put(record);
    onChanged();
    onNotice(tr(lang, 'পরীক্ষার রুটিন সংরক্ষিত হয়েছে।', 'Exam routine saved.'));
  };

  const handleExportPdf = () => {
    exportRowsToPdf({
      fileName: `Exam_Routine_${activeExam?.name || 'Schedule'}`,
      title: `${profile.nameEn} - Exam Routine`,
      subtitle: `${activeExam?.name || ''} | Academic Year: ${academicYear}`,
      headers: ['Date', 'Class', 'Subject', 'Start', 'End', 'Duration (min)', 'Room'],
      rows: entries.map(en => [en.date, en.className, en.subjectName, en.startTime, en.endTime, en.durationMinutes, en.room]),
    });
  };

  const handleExportWord = async () => {
    await exportRowsToWord({
      fileName: `Exam_Routine_${activeExam?.name || 'Schedule'}`,
      title: `${profile.nameEn} - Exam Routine`,
      subtitle: `${activeExam?.name || ''} (${academicYear})`,
      headers: ['Date', 'Class', 'Subject', 'Start', 'End', 'Duration (min)', 'Room'],
      rows: entries.map(en => [en.date, en.className, en.subjectName, en.startTime, en.endTime, en.durationMinutes, en.room]),
    });
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <Calendar className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'পরীক্ষার রুটিন জেনারেটর', 'Exam Routine Generator')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, 'স্বয়ংক্রিয় সময়/কক্ষ ওভারল্যাপ শনাক্তকরণসহ প্রিন্টযোগ্য A4 রুটিন।', 'Automatic time & room overlap detection with printable A4 routine.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeExam?.id || ''}
            onChange={e => setSelectedExamId(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-white"
          >
            {exams.length === 0 && <option value="">{tr(lang, 'কোনো পরীক্ষা নেই', 'No exams yet')}</option>}
            {exams.map(ex => (
              <option key={ex.id} value={ex.id}>
                {ex.name} ({ex.className})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleAutoPopulateFromExam}
            disabled={!activeExam}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-800 text-stone-700 dark:text-slate-200 disabled:opacity-40"
          >
            {tr(lang, 'বিষয় থেকে অটো তৈরি', 'Auto-fill Subjects')}
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={!activeExam}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-40"
          >
            {tr(lang, 'রুটিন সংরক্ষণ', 'Save Routine')}
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> PDF
          </button>
          <button
            type="button"
            onClick={handleExportWord}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5" /> Word
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" /> {tr(lang, 'প্রিন্ট', 'Print')}
          </button>
        </div>
      </div>

      {overlaps.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-800 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4" />
            {tr(lang, `${formatNum(overlaps.length, lang)}টি সময়/কক্ষ ওভারল্যাপ পাওয়া গেছে`, `${overlaps.length} schedule overlap(s) detected`)}
          </div>
          <ul className="text-xs text-amber-700 dark:text-amber-300 list-disc pl-5 space-y-0.5">
            {overlaps.map((c, idx) => (
              <li key={idx}>{c.reason}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Add Slot Form */}
      <form
        onSubmit={handleAddEntry}
        className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 items-end print:hidden"
      >
        <div>
          <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'তারিখ', 'Date')}</label>
          <input
            type="date"
            required
            value={form.date}
            onChange={e => setForm(f => ({ ...f, date: e.target.value }))}
            className="w-full px-2.5 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'শ্রেণি', 'Class')}</label>
          <input
            type="text"
            required
            value={form.className}
            onChange={e => setForm(f => ({ ...f, className: e.target.value }))}
            className="w-full px-2.5 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'বিষয়', 'Subject')}</label>
          <input
            type="text"
            required
            value={form.subjectName}
            onChange={e => setForm(f => ({ ...f, subjectName: e.target.value }))}
            className="w-full px-2.5 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'শুরু', 'Start Time')}</label>
          <input
            type="text"
            required
            value={form.startTime}
            onChange={e => setForm(f => ({ ...f, startTime: e.target.value }))}
            placeholder="10:00 AM"
            className="w-full px-2.5 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'শেষ', 'End Time')}</label>
          <input
            type="text"
            required
            value={form.endTime}
            onChange={e => setForm(f => ({ ...f, endTime: e.target.value }))}
            placeholder="01:00 PM"
            className="w-full px-2.5 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-stone-500 mb-1">{tr(lang, 'কক্ষ', 'Room')}</label>
          <input
            type="text"
            required
            value={form.room}
            onChange={e => setForm(f => ({ ...f, room: e.target.value }))}
            className="w-full px-2.5 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
        </div>
        <button
          type="submit"
          className="px-3 py-2 text-sm font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4" /> {tr(lang, 'যোগ করুন', 'Add Slot')}
        </button>
      </form>

      {/* Printable A4 Sheet */}
      <div
        ref={printRef}
        className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-6 overflow-x-auto"
      >
        <div className="text-center pb-4 border-b border-stone-200 dark:border-slate-800 mb-4">
          <h3 className="text-lg font-bold text-stone-900 dark:text-white">
            {lang === 'bn' ? profile.nameBn : profile.nameEn}
          </h3>
          <p className="text-xs text-stone-500 dark:text-slate-400">
            {activeExam ? `${activeExam.name} · ${activeExam.className} · ${activeExam.academicYear}` : tr(lang, 'পরীক্ষার সময়সূচি', 'Examination Schedule')}
          </p>
        </div>

        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b border-stone-200 dark:border-slate-700 text-left text-xs uppercase text-stone-500">
              <th className="py-2.5 px-3">{tr(lang, 'তারিখ', 'Date')}</th>
              <th className="py-2.5 px-3">{tr(lang, 'শ্রেণি', 'Class')}</th>
              <th className="py-2.5 px-3">{tr(lang, 'বিষয়', 'Subject')}</th>
              <th className="py-2.5 px-3">{tr(lang, 'সময়', 'Time')}</th>
              <th className="py-2.5 px-3">{tr(lang, 'সময়কাল', 'Duration')}</th>
              <th className="py-2.5 px-3">{tr(lang, 'কক্ষ', 'Room')}</th>
              <th className="py-2.5 px-3 text-right print:hidden">{tr(lang, 'অ্যাকশন', 'Action')}</th>
            </tr>
          </thead>
          <tbody>
            {entries.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-stone-400">
                  {tr(lang, 'কোনো পরীক্ষার তারিখ যুক্ত করা হয়নি।', 'No exam routine entries added yet.')}
                </td>
              </tr>
            ) : (
              entries.map(en => {
                const hasConflict = overlaps.some(o => o.a === en.id || o.b === en.id);
                return (
                  <tr
                    key={en.id}
                    className={`border-b border-stone-100 dark:border-slate-800/70 ${
                      hasConflict ? 'bg-amber-50/60 dark:bg-amber-950/20' : ''
                    }`}
                  >
                    <td className="py-2.5 px-3 font-mono tabular-nums">{en.date}</td>
                    <td className="py-2.5 px-3 font-medium">{en.className}</td>
                    <td className="py-2.5 px-3 font-semibold text-stone-900 dark:text-white">{en.subjectName}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">
                      {en.startTime} - {en.endTime}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {formatNum(en.durationMinutes, lang)} {tr(lang, 'মি.', 'min')}
                    </td>
                    <td className="py-2.5 px-3">{en.room}</td>
                    <td className="py-2.5 px-3 text-right print:hidden">
                      <button
                        type="button"
                        onClick={() => setEntries(prev => prev.filter(x => x.id !== en.id))}
                        className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 2. SMART SEAT PLAN MODULE                                          */
/* ------------------------------------------------------------------ */
interface SeatPlanModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  exams: ExamRecord[];
  students: StudentRecord[];
  seatPlans: SeatPlanRecord[];
  academicYear: string;
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const SeatPlanModule: React.FC<SeatPlanModuleProps> = ({
  lang,
  profile,
  exams,
  students,
  seatPlans,
  academicYear,
  onChanged,
  onNotice,
}) => {
  const [selectedExamId, setSelectedExamId] = useState(exams[0]?.id || '');
  const activeExam = exams.find(e => e.id === selectedExamId) || exams[0];

  const existingPlan = useMemo(
    () => seatPlans.find(s => s.examId === (activeExam?.id || '')),
    [seatPlans, activeExam]
  );

  const availableClasses = useMemo(
    () => Array.from(new Set(students.filter(s => s.status === 'Active').map(s => s.className))).sort(),
    [students]
  );

  const [selectedClasses, setSelectedClasses] = useState<string[]>(() =>
    existingPlan?.selectedClasses || (activeExam ? [activeExam.className] : availableClasses.slice(0, 2))
  );
  const [mixClasses, setMixClasses] = useState<boolean>(existingPlan?.mixClasses ?? true);
  const [rooms, setRooms] = useState<ExamRoomConfig[]>(() =>
    existingPlan?.rooms || [
      { id: 'rm-1', roomName: 'Room 101', benches: 15, studentsPerBench: 2, totalCapacity: 30 },
      { id: 'rm-2', roomName: 'Room 102', benches: 15, studentsPerBench: 2, totalCapacity: 30 },
    ]
  );
  const [allocations, setAllocations] = useState<SeatAllocationItem[]>(() => existingPlan?.allocations || []);
  const [swapIndex, setSwapIndex] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<'room' | 'labels'>('room');

  const printSheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (existingPlan) {
      setSelectedClasses(existingPlan.selectedClasses);
      setMixClasses(existingPlan.mixClasses);
      setRooms(existingPlan.rooms);
      setAllocations(existingPlan.allocations);
    }
  }, [existingPlan]);

  const targetStudents = useMemo(() => {
    return students
      .filter(s => s.status === 'Active' && selectedClasses.includes(s.className))
      .sort((a, b) => a.className.localeCompare(b.className) || Number(a.rollNumber) - Number(b.rollNumber));
  }, [students, selectedClasses]);

  const totalCapacity = useMemo(() => rooms.reduce((sum, r) => sum + r.benches * r.studentsPerBench, 0), [rooms]);

  const duplicateCheck = useMemo(() => {
    const seen = new Set<string>();
    const dups: string[] = [];
    allocations.forEach(a => {
      if (seen.has(a.studentId)) dups.push(a.studentName);
      seen.add(a.studentId);
    });
    return dups;
  }, [allocations]);

  const handleGenerate = () => {
    if (targetStudents.length === 0) {
      onNotice(tr(lang, 'নির্বাচিত শ্রেণিতে কোনো সক্রিয় শিক্ষার্থী নেই।', 'No active students found in selected classes.'));
      return;
    }

    // Interleave students by class if mixClasses is true
    let ordered: StudentRecord[] = [];
    if (mixClasses && selectedClasses.length > 1) {
      const queues = selectedClasses.map(cls =>
        targetStudents.filter(s => s.className === cls)
      );
      let idx = 0;
      while (ordered.length < targetStudents.length) {
        let added = false;
        for (const q of queues) {
          if (idx < q.length) {
            ordered.push(q[idx]);
            added = true;
          }
        }
        if (!added) break;
        idx++;
      }
    } else {
      ordered = [...targetStudents];
    }

    const nextAlloc: SeatAllocationItem[] = [];
    let studentCursor = 0;

    for (const rm of rooms) {
      for (let seatPos = 1; seatPos <= rm.studentsPerBench; seatPos++) {
        for (let bench = 1; bench <= rm.benches; bench++) {
          if (studentCursor >= ordered.length) break;
          const st = ordered[studentCursor++];
          nextAlloc.push({
            roomId: rm.id,
            roomName: rm.roomName,
            benchNumber: bench,
            seatPosition: seatPos,
            studentId: st.id,
            studentName: lang === 'bn' ? st.nameBn || st.nameEn : st.nameEn,
            className: st.className,
            sectionName: st.sectionName,
            rollNumber: st.rollNumber,
          });
        }
      }
    }

    setAllocations(nextAlloc);
    if (ordered.length > totalCapacity) {
      onNotice(
        tr(
          lang,
          `সতর্কতা: মোট আসন (${totalCapacity}) শিক্ষার্থীর সংখ্যার (${ordered.length}) চেয়ে কম!`,
          `Capacity warning: ${ordered.length} students exceed ${totalCapacity} total seats.`
        )
      );
    } else {
      onNotice(tr(lang, `${nextAlloc.length} জন শিক্ষার্থীর সিট প্ল্যান তৈরি হয়েছে।`, `Allocated ${nextAlloc.length} seats.`));
    }
  };

  const handleSwapClick = (idx: number) => {
    if (swapIndex === null) {
      setSwapIndex(idx);
      return;
    }
    if (swapIndex === idx) {
      setSwapIndex(null);
      return;
    }
    setAllocations(prev => {
      const next = [...prev];
      const A = next[swapIndex];
      const B = next[idx];
      next[swapIndex] = {
        ...A,
        studentId: B.studentId,
        studentName: B.studentName,
        className: B.className,
        sectionName: B.sectionName,
        rollNumber: B.rollNumber,
      };
      next[idx] = {
        ...B,
        studentId: A.studentId,
        studentName: A.studentName,
        className: A.className,
        sectionName: A.sectionName,
        rollNumber: A.rollNumber,
      };
      return next;
    });
    setSwapIndex(null);
    onNotice(tr(lang, 'দুই শিক্ষার্থীর আসন বিনিময় করা হয়েছে।', 'Seats swapped successfully.'));
  };

  const handleSavePlan = async () => {
    const plan: SeatPlanRecord = {
      id: existingPlan?.id || `seat-${activeExam?.id || 'general'}`,
      examId: activeExam?.id || 'general',
      examName: activeExam?.name || 'General Examination',
      academicYear,
      mixClasses,
      selectedClasses,
      rooms,
      allocations,
      updatedAt: new Date().toISOString(),
    };
    await erpDb.seatPlans.put(plan);
    onChanged();
    onNotice(tr(lang, 'সিট প্ল্যান সংরক্ষিত হয়েছে।', 'Seat plan saved.'));
  };

  const handleExportPdf = async () => {
    if (printSheetRef.current) {
      await exportElementsToPdf([printSheetRef.current], `Seat_Plan_${activeExam?.name || 'Exam'}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <Grid className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            {tr(lang, 'স্মার্ট সিট প্ল্যান জেনারেটর', 'Smart Seat Plan Generator')}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {tr(lang, 'ভিন্ন শ্রেণি মিক্সিং, আসন সক্ষমতা যাচাই ও ম্যানুয়াল সিট সোয়্যাপ সুবিধা।', 'Class mixing toggle, capacity & duplicate checks, and manual seat swap.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeExam?.id || ''}
            onChange={e => setSelectedExamId(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            {exams.length === 0 && <option value="">{tr(lang, 'সাধারণ পরীক্ষা', 'General Exam')}</option>}
            {exams.map(ex => (
              <option key={ex.id} value={ex.id}>{ex.name}</option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleGenerate}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white flex items-center gap-1.5"
          >
            <Shuffle className="w-3.5 h-3.5" /> {tr(lang, 'অটো সিট বণ্টন', 'Auto Allocate')}
          </button>

          <button
            type="button"
            onClick={handleSavePlan}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-800"
          >
            {tr(lang, 'সংরক্ষণ', 'Save')}
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> PDF
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-2 text-xs font-semibold rounded-lg border border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" /> {tr(lang, 'প্রিন্ট', 'Print')}
          </button>
        </div>
      </div>

      {/* Config Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 print:hidden">
        <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-stone-900 dark:text-white">
              {tr(lang, 'শ্রেণি নির্বাচন ও মিক্সিং', 'Classes & Bench Mixing')}
            </h3>
            <span className="text-xs text-stone-500 tabular-nums">
              {tr(lang, `মোট শিক্ষার্থী: ${formatNum(targetStudents.length, lang)}`, `Total Students: ${targetStudents.length}`)}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {availableClasses.map(cls => {
              const checked = selectedClasses.includes(cls);
              return (
                <label
                  key={cls}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer select-none ${
                    checked
                      ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                      : 'border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={checked}
                    onChange={() =>
                      setSelectedClasses(prev =>
                        prev.includes(cls) ? prev.filter(c => c !== cls) : [...prev, cls]
                      )
                    }
                  />
                  {cls}
                </label>
              );
            })}
          </div>

          <label className="flex items-center gap-2 text-xs text-stone-700 dark:text-slate-300 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={mixClasses}
              onChange={e => setMixClasses(e.target.checked)}
              className="rounded border-stone-300 text-emerald-700"
            />
            {tr(lang, 'একই বেঞ্চ/কক্ষে ভিন্ন শ্রেণির শিক্ষার্থী মিক্স করুন', 'Mix different classes on same bench / room')}
          </label>
        </div>

        <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-stone-900 dark:text-white">
              {tr(lang, 'পরীক্ষার কক্ষ ও আসন সংখ্যা', 'Exam Rooms & Capacity')}
            </h3>
            <button
              type="button"
              onClick={() =>
                setRooms(prev => [
                  ...prev,
                  {
                    id: `rm-${Date.now()}`,
                    roomName: `Room ${101 + prev.length}`,
                    benches: 15,
                    studentsPerBench: 2,
                    totalCapacity: 30,
                  },
                ])
              }
              className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> {tr(lang, 'কক্ষ যোগ করুন', 'Add Room')}
            </button>
          </div>

          <div className="space-y-2 max-h-40 overflow-y-auto">
            {rooms.map((rm, idx) => (
              <div key={rm.id} className="grid grid-cols-12 gap-2 items-center text-xs">
                <input
                  value={rm.roomName}
                  onChange={e =>
                    setRooms(prev =>
                      prev.map((r, i) => (i === idx ? { ...r, roomName: e.target.value } : r))
                    )
                  }
                  className="col-span-4 px-2 py-1.5 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  type="number"
                  min={1}
                  value={rm.benches}
                  onChange={e => {
                    const benches = Math.max(1, Number(e.target.value));
                    setRooms(prev =>
                      prev.map((r, i) =>
                        i === idx ? { ...r, benches, totalCapacity: benches * r.studentsPerBench } : r
                      )
                    );
                  }}
                  className="col-span-3 px-2 py-1.5 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                  title="Benches"
                />
                <input
                  type="number"
                  min={1}
                  max={4}
                  value={rm.studentsPerBench}
                  onChange={e => {
                    const studentsPerBench = Math.max(1, Number(e.target.value));
                    setRooms(prev =>
                      prev.map((r, i) =>
                        i === idx
                          ? { ...r, studentsPerBench, totalCapacity: r.benches * studentsPerBench }
                          : r
                      )
                    );
                  }}
                  className="col-span-2 px-2 py-1.5 rounded border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 tabular-nums"
                  title="Per Bench"
                />
                <span className="col-span-2 text-right font-mono tabular-nums text-stone-600 dark:text-slate-300">
                  {rm.benches * rm.studentsPerBench}
                </span>
                <button
                  type="button"
                  onClick={() => setRooms(prev => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 text-rose-600 flex justify-end"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="text-xs flex items-center justify-between pt-2 border-t border-stone-100 dark:border-slate-800">
            <span className="text-stone-500">
              {tr(lang, 'মোট আসন সক্ষমতা:', 'Total Seat Capacity:')} <strong className="tabular-nums">{totalCapacity}</strong>
            </span>
            {targetStudents.length > totalCapacity ? (
              <span className="text-rose-600 font-semibold">
                {tr(lang, `${targetStudents.length - totalCapacity}টি আসন কম`, `${targetStudents.length - totalCapacity} seats short`)}
              </span>
            ) : (
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> {tr(lang, 'সক্ষমতা পর্যাপ্ত', 'Capacity OK')}
              </span>
            )}
          </div>
        </div>
      </div>

      {duplicateCheck.length > 0 && (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-xl p-3 text-xs text-rose-700 dark:text-rose-300">
          {tr(lang, 'ডুপ্লিকেট শিক্ষার্থী শনাক্ত হয়েছে:', 'Duplicate students detected:')} {duplicateCheck.join(', ')}
        </div>
      )}

      {/* View mode switch */}
      <div className="flex items-center justify-between print:hidden">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setViewMode('room')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
              viewMode === 'room'
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300'
            }`}
          >
            {tr(lang, 'কক্ষভিত্তিক তালিকা', 'Room-wise List')}
          </button>
          <button
            type="button"
            onClick={() => setViewMode('labels')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${
              viewMode === 'labels'
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300'
            }`}
          >
            {tr(lang, 'বেঞ্চ সিট লেবেল (প্রিন্ট)', 'Seat Labels (Printable)')}
          </button>
        </div>
        {swapIndex !== null && (
          <span className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1">
            <ArrowLeftRight className="w-3.5 h-3.5" />
            {tr(lang, 'বিনিময়ের জন্য দ্বিতীয় আসনে ক্লিক করুন', 'Click another seat to swap')}
          </span>
        )}
      </div>

      {/* Printable Allocations */}
      <div ref={printSheetRef} className="space-y-6">
        {allocations.length === 0 ? (
          <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-stone-400">
            {tr(lang, 'শ্রেণি ও কক্ষ নির্বাচন করে "অটো সিট বণ্টন" বাটনে ক্লিক করুন।', 'Select classes & rooms then click Auto Allocate.')}
          </div>
        ) : viewMode === 'room' ? (
          rooms.map(rm => {
            const roomSeats = allocations
              .map((a, idx) => ({ ...a, globalIdx: idx }))
              .filter(a => a.roomId === rm.id);
            if (roomSeats.length === 0) return null;
            return (
              <div
                key={rm.id}
                className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-5"
              >
                <div className="flex items-center justify-between pb-3 mb-3 border-b border-stone-200 dark:border-slate-800">
                  <div>
                    <h4 className="font-bold text-stone-900 dark:text-white">
                      {rm.roomName} · {activeExam?.name || tr(lang, 'পরীক্ষা', 'Exam')}
                    </h4>
                    <p className="text-xs text-stone-500">
                      {lang === 'bn' ? profile.nameBn : profile.nameEn}
                    </p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-stone-600 dark:text-slate-300">
                    {roomSeats.length} / {rm.benches * rm.studentsPerBench} {tr(lang, 'আসন', 'seats')}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {roomSeats.map(item => (
                    <button
                      type="button"
                      key={`${item.roomId}-${item.benchNumber}-${item.seatPosition}`}
                      onClick={() => handleSwapClick(item.globalIdx)}
                      className={`text-left p-2.5 rounded-lg border text-xs transition ${
                        swapIndex === item.globalIdx
                          ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30'
                          : 'border-stone-200 dark:border-slate-700 hover:border-emerald-400'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] text-stone-500 mb-0.5 tabular-nums">
                        <span>Bench {item.benchNumber} · Seat {item.seatPosition}</span>
                        <span className="font-mono font-bold text-stone-700 dark:text-slate-200">Roll {item.rollNumber}</span>
                      </div>
                      <div className="font-semibold text-stone-900 dark:text-white truncate">{item.studentName}</div>
                      <div className="text-[11px] text-stone-500">{item.className} ({item.sectionName})</div>
                    </button>
                  ))}
                </div>
              </div>
            );
          })
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 bg-white p-4 rounded-xl border border-stone-200">
            {allocations.map((a, idx) => (
              <div
                key={idx}
                className="border border-stone-400 rounded-lg p-3 text-center bg-white text-stone-900"
              >
                <div className="text-[10px] font-bold uppercase text-emerald-800 truncate">{profile.nameEn}</div>
                <div className="text-[11px] text-stone-500 truncate">{activeExam?.name || 'Exam'}</div>
                <div className="my-1.5 text-lg font-bold font-mono tabular-nums">Roll: {a.rollNumber}</div>
                <div className="text-xs font-semibold truncate">{a.studentName}</div>
                <div className="text-[11px] text-stone-600">{a.className} ({a.sectionName})</div>
                <div className="mt-1.5 pt-1 border-t border-stone-200 text-[10px] font-mono text-stone-600">
                  {a.roomName} · B{a.benchNumber}-S{a.seatPosition}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* 3. LIVE ROUTINE DISPLAY MODULE                                     */
/* ------------------------------------------------------------------ */
interface LiveRoutineModuleProps {
  lang: ErpLanguage;
  profile: SchoolProfile;
  routineState: AppState;
  onOpenFullTimetable: () => void;
}

export const LiveRoutineModule: React.FC<LiveRoutineModuleProps> = ({
  lang,
  profile,
  routineState,
  onOpenFullTimetable,
}) => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const live = useMemo(
    () =>
      resolveLiveSlotStatus(
        routineState.settings.periodTimings || [],
        routineState.settings.workingDays || [],
        now
      ),
    [routineState.settings.periodTimings, routineState.settings.workingDays, now]
  );

  const currentPeriodIndex = live.currentWindow?.period.periodIndex ?? null;
  const nextPeriodIndex = live.nextWindow?.period.periodIndex ?? null;

  const progressPct = useMemo(() => {
    if (!live.currentWindow) return 0;
    const nowMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    const total = live.currentWindow.endMinutes - live.currentWindow.startMinutes;
    if (total <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round(((nowMin - live.currentWindow.startMinutes) / total) * 100)));
  }, [live.currentWindow, now]);

  const activeRows = useMemo(() => {
    const rows: {
      className: string;
      sectionName: string;
      currentSubject: string;
      currentTeacher: string;
      nextSubject: string;
      nextTeacher: string;
    }[] = [];

    routineState.classes.forEach(cls => {
      cls.sections.forEach(sec => {
        const curEntry = currentPeriodIndex
          ? routineState.entries.find(
              e =>
                e.classId === cls.id &&
                e.sectionId === sec.id &&
                e.day === live.todayEnum &&
                e.periodIndex === currentPeriodIndex
            )
          : undefined;

        const nxtEntry = nextPeriodIndex
          ? routineState.entries.find(
              e =>
                e.classId === cls.id &&
                e.sectionId === sec.id &&
                e.day === live.todayEnum &&
                e.periodIndex === nextPeriodIndex
            )
          : undefined;

        const curSub = routineState.subjects.find(s => s.id === curEntry?.subjectId)?.name || '—';
        const curTea = routineState.teachers.find(t => t.id === curEntry?.teacherId)?.name || '—';
        const nxtSub = routineState.subjects.find(s => s.id === nxtEntry?.subjectId)?.name || '—';
        const nxtTea = routineState.teachers.find(t => t.id === nxtEntry?.teacherId)?.name || '—';

        rows.push({
          className: cls.name,
          sectionName: sec.name,
          currentSubject: curSub,
          currentTeacher: curTea,
          nextSubject: nxtSub,
          nextTeacher: nxtTea,
        });
      });
    });

    return rows;
  }, [routineState, live.todayEnum, currentPeriodIndex, nextPeriodIndex]);

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl p-6 flex flex-wrap items-center justify-between gap-6">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <Radio className="w-4 h-4" />
            {lang === 'bn' ? profile.nameBn : profile.nameEn} · {live.todayEnum}
          </div>
          <h2 className="text-3xl font-bold font-mono tabular-nums text-stone-900 dark:text-white mt-1">
            {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-1">
            {now.toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-US', {
              weekday: 'long',
              year: 'numeric',
              month: 'long',
              day: 'numeric',
            })}
          </p>
        </div>

        <div className="flex-1 min-w-[260px] max-w-md space-y-2">
          {live.currentWindow ? (
            <>
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-stone-900 dark:text-white">
                  {live.currentWindow.period.label} ({live.currentWindow.period.startTime} - {live.currentWindow.period.endTime})
                </span>
                <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatNum(live.remainingMinutes ?? 0, lang)} {tr(lang, 'মি. বাকি', 'min left')}
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-stone-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all duration-500"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              {live.nextWindow && (
                <div className="text-xs text-stone-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  {tr(lang, 'পরবর্তী পিরিয়ড:', 'Next Period:')} {live.nextWindow.period.label} ({live.nextWindow.period.startTime})
                </div>
              )}
            </>
          ) : (
            <div className="p-3 rounded-lg bg-stone-50 dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs text-stone-600 dark:text-slate-300">
              {live.isWorkingDay
                ? live.nextWindow
                  ? tr(
                      lang,
                      `পরবর্তী ক্লাস শুরু হবে ${live.nextWindow.period.startTime} (${live.nextWindow.period.label})`,
                      `Next class starts at ${live.nextWindow.period.startTime} (${live.nextWindow.period.label})`
                    )
                  : tr(lang, 'আজকের নির্ধারিত ক্লাস সময় শেষ হয়েছে।', 'School hours finished for today.')
                : tr(lang, 'আজ সাপ্তাহিক ছুটির দিন।', 'Today is an off day.')}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenFullTimetable}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white"
        >
          {tr(lang, 'স্মার্ট রুটিন এডিটর খুলুন', 'Open Smart Routine')}
        </button>
      </div>

      {/* Live Class Grid */}
      <div className="bg-white dark:bg-[#141a20] border border-stone-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-bold text-stone-900 dark:text-white">
            {tr(lang, 'সকল শ্রেণির লাইভ ক্লাস অবস্থা', 'All Classes Live Period Board')}
          </h3>
          <span className="text-xs text-stone-500 tabular-nums">
            {activeRows.length} {tr(lang, 'শাখা', 'sections')}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-stone-200 dark:border-slate-800 text-left text-xs uppercase text-stone-500">
                <th className="py-2.5 px-4">{tr(lang, 'শ্রেণি ও শাখা', 'Class & Section')}</th>
                <th className="py-2.5 px-4">{tr(lang, 'চলমান বিষয়', 'Current Subject')}</th>
                <th className="py-2.5 px-4">{tr(lang, 'বর্তমান শিক্ষক', 'Current Teacher')}</th>
                <th className="py-2.5 px-4">{tr(lang, 'পরবর্তী বিষয়', 'Next Subject')}</th>
                <th className="py-2.5 px-4">{tr(lang, 'পরবর্তী শিক্ষক', 'Next Teacher')}</th>
              </tr>
            </thead>
            <tbody>
              {activeRows.map((row, idx) => (
                <tr key={idx} className="border-b border-stone-100 dark:border-slate-800/70">
                  <td className="py-2.5 px-4 font-semibold text-stone-900 dark:text-white">
                    {row.className} · {row.sectionName}
                  </td>
                  <td className="py-2.5 px-4 font-medium text-emerald-700 dark:text-emerald-400">{row.currentSubject}</td>
                  <td className="py-2.5 px-4 text-stone-700 dark:text-slate-300">{row.currentTeacher}</td>
                  <td className="py-2.5 px-4 text-stone-600 dark:text-slate-400">{row.nextSubject}</td>
                  <td className="py-2.5 px-4 text-stone-500 dark:text-slate-400">{row.nextTeacher}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
