import React, { useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Download, Printer, Save, ScanLine } from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { recordErpAudit } from '../security';
import { exportRowsToExcel, exportRowsToPdf } from '../services/erpExportService';
import { StudentQrScannerModal } from '../components/StudentQrScannerModal';
import {
  AttendanceStatus,
  ErpLanguage,
  ErpUserRole,
  StaffRecord,
  StudentAttendanceRecord,
  StudentRecord,
  TeacherAttendanceRecord,
} from '../types';
import { SchoolClass } from '../../types';

interface AttendanceModuleProps {
  lang: ErpLanguage;
  students: StudentRecord[];
  staff: StaffRecord[];
  classes: SchoolClass[];
  studentAttendance: StudentAttendanceRecord[];
  teacherAttendance: TeacherAttendanceRecord[];
  academicYear: string;
  currentUser: { username: string; role: ErpUserRole };
  onChanged: () => void;
  onNotice: (msg: string) => void;
}

export const AttendanceModule: React.FC<AttendanceModuleProps> = ({
  lang,
  students,
  staff,
  classes,
  studentAttendance,
  teacherAttendance,
  academicYear,
  currentUser,
  onChanged,
  onNotice,
}) => {
  const [mode, setMode] = useState<'student_daily' | 'student_report' | 'teacher_daily' | 'teacher_report'>('student_daily');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [selectedClass, setSelectedClass] = useState(classes[0]?.name || 'Play');
  const [selectedSection, setSelectedSection] = useState(classes[0]?.sections[0]?.name || 'A');
  const [reportPeriod, setReportPeriod] = useState<'monthly' | 'quarterly' | 'annual'>('monthly');
  const [reportMonth, setReportMonth] = useState(new Date().toISOString().slice(0, 7));
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);

  const classObj = useMemo(() => classes.find(c => c.name === selectedClass), [classes, selectedClass]);

  const classStudents = useMemo(
    () =>
      students
        .filter(s => s.status === 'Active' && s.className === selectedClass && s.sectionName === selectedSection)
        .sort((a, b) => Number(a.rollNumber || 9999) - Number(b.rollNumber || 9999)),
    [students, selectedClass, selectedSection]
  );

  const existingStudentDoc = useMemo(
    () => studentAttendance.find(a => a.date === date && a.className === selectedClass && a.sectionName === selectedSection),
    [studentAttendance, date, selectedClass, selectedSection]
  );

  const [draftStudentMap, setDraftStudentMap] = useState<Record<string, AttendanceStatus>>({});

  const effectiveStudentMap = useMemo(() => {
    const base: Record<string, AttendanceStatus> = {};
    classStudents.forEach(s => {
      base[s.id] = draftStudentMap[s.id] || existingStudentDoc?.records[s.id] || 'Present';
    });
    return base;
  }, [classStudents, draftStudentMap, existingStudentDoc]);

  const existingTeacherDoc = useMemo(
    () => teacherAttendance.find(a => a.date === date),
    [teacherAttendance, date]
  );
  const [draftTeacherMap, setDraftTeacherMap] = useState<Record<string, AttendanceStatus>>({});

  const effectiveTeacherMap = useMemo(() => {
    const base: Record<string, AttendanceStatus> = {};
    staff.forEach(s => {
      base[s.id] = draftTeacherMap[s.id] || existingTeacherDoc?.records[s.id] || 'Present';
    });
    return base;
  }, [staff, draftTeacherMap, existingTeacherDoc]);

  const handleSaveStudentAttendance = async () => {
    const id = `${date}__${selectedClass}__${selectedSection}`;
    const doc: StudentAttendanceRecord = {
      id,
      date,
      className: selectedClass,
      sectionName: selectedSection,
      academicYear,
      records: effectiveStudentMap,
      markedBy: currentUser.username,
      updatedAt: new Date().toISOString(),
    };
    await erpDb.studentAttendance.put(doc);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'update',
      module: 'Attendance',
      targetId: id,
      summary: `Marked attendance for ${selectedClass}-${selectedSection} on ${date}`,
    });
    setDraftStudentMap({});
    onChanged();
    onNotice(tr(lang, 'শিক্ষার্থী উপস্থিতি সংরক্ষিত হয়েছে।', 'Student attendance saved.'));
  };

  const handleSaveTeacherAttendance = async () => {
    const doc: TeacherAttendanceRecord = {
      id: date,
      date,
      records: effectiveTeacherMap,
      markedBy: currentUser.username,
      updatedAt: new Date().toISOString(),
    };
    await erpDb.teacherAttendance.put(doc);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'update',
      module: 'TeacherAttendance',
      targetId: date,
      summary: `Marked teacher attendance on ${date}`,
    });
    setDraftTeacherMap({});
    onChanged();
    onNotice(tr(lang, 'শিক্ষক উপস্থিতি সংরক্ষিত হয়েছে।', 'Teacher attendance saved.'));
  };

  // Summary calculation for Monthly / Quarterly / Annual student attendance
  const studentReportRows = useMemo(() => {
    const year = reportMonth.slice(0, 4);
    const monthNum = Number(reportMonth.slice(5, 7));
    const qStart = Math.floor((monthNum - 1) / 3) * 3 + 1;
    const relevantDocs = studentAttendance.filter(a => {
      if (a.className !== selectedClass || a.sectionName !== selectedSection) return false;
      if (reportPeriod === 'monthly') return a.date.startsWith(reportMonth);
      if (reportPeriod === 'quarterly') {
        const y = a.date.slice(0, 4);
        const m = Number(a.date.slice(5, 7));
        return y === year && m >= qStart && m < qStart + 3;
      }
      return a.date.startsWith(year);
    });

    return classStudents.map(stu => {
      let present = 0, absent = 0, late = 0, leave = 0;
      relevantDocs.forEach(doc => {
        const st = doc.records[stu.id];
        if (st === 'Present') present++;
        else if (st === 'Absent') absent++;
        else if (st === 'Late') late++;
        else if (st === 'Leave') leave++;
      });
      const total = present + absent + late + leave;
      const pct = total > 0 ? Math.round(((present + late) / total) * 100) : 0;
      return { stu, present, absent, late, leave, total, pct };
    });
  }, [studentAttendance, selectedClass, selectedSection, reportPeriod, reportMonth, classStudents]);

  const teacherReportRows = useMemo(() => {
    const year = reportMonth.slice(0, 4);
    const relevantDocs = teacherAttendance.filter(a =>
      reportPeriod === 'annual' ? a.date.startsWith(year) : a.date.startsWith(reportMonth)
    );
    return staff.map(stf => {
      let present = 0, absent = 0, late = 0, leave = 0;
      relevantDocs.forEach(doc => {
        const st = doc.records[stf.id];
        if (st === 'Present') present++;
        else if (st === 'Absent') absent++;
        else if (st === 'Late') late++;
        else if (st === 'Leave') leave++;
      });
      const total = present + absent + late + leave;
      const pct = total > 0 ? Math.round(((present + late) / total) * 100) : 0;
      return { staff: stf, present, absent, late, leave, total, pct };
    });
  }, [teacherAttendance, staff, reportPeriod, reportMonth]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-[#145343] dark:text-emerald-400" />
            <span>{tr(lang, 'উপস্থিতি ও হাজিরা ব্যবস্থাপনা', 'Attendance Management')}</span>
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400">
            {tr(lang, 'দৈনিক, মাসিক, ত্রৈমাসিক ও বার্ষিক উপস্থিতি এবং প্রিন্টেবল রেজিস্টার', 'Daily, Monthly, Quarterly & Annual attendance registers')}
          </p>
        </div>

        <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 text-xs">
          {([
            ['student_daily', tr(lang, 'দৈনিক শিক্ষার্থী', 'Student Daily')],
            ['student_report', tr(lang, 'শিক্ষার্থী রিপোর্ট', 'Student Summary')],
            ['teacher_daily', tr(lang, 'দৈনিক শিক্ষক', 'Teacher Daily')],
            ['teacher_report', tr(lang, 'শিক্ষক রিপোর্ট', 'Teacher Summary')],
          ] as const).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setMode(k)}
              className={`px-3 py-1.5 rounded-md font-semibold ${
                mode === k ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs' : 'text-stone-600 dark:text-slate-300'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {/* Controls */}
      <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3 flex flex-wrap items-center gap-3 text-xs">
        {(mode === 'student_daily' || mode === 'teacher_daily') ? (
          <div>
            <label className="mr-2 font-semibold">{tr(lang, 'তারিখ:', 'Date:')}</label>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
          </div>
        ) : (
          <>
            <select value={reportPeriod} onChange={e => setReportPeriod(e.target.value as any)} className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
              <option value="monthly">{tr(lang, 'মাসিক', 'Monthly')}</option>
              <option value="quarterly">{tr(lang, 'ত্রৈমাসিক', 'Quarterly')}</option>
              <option value="annual">{tr(lang, 'বার্ষিক', 'Annual')}</option>
            </select>
            <input type="month" value={reportMonth} onChange={e => setReportMonth(e.target.value)} className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
          </>
        )}

        {(mode === 'student_daily' || mode === 'student_report') && (
          <>
            <select
              value={selectedClass}
              onChange={e => {
                const c = classes.find(x => x.name === e.target.value);
                setSelectedClass(e.target.value);
                setSelectedSection(c?.sections[0]?.name || 'A');
              }}
              className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {classes.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
            </select>
            <select value={selectedSection} onChange={e => setSelectedSection(e.target.value)} className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
              {(classObj?.sections || [{ id: 'a', name: 'A' }]).map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
            </select>
          </>
        )}
      </div>

      {mode === 'student_daily' && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-semibold text-stone-700 dark:text-slate-300">
              {selectedClass} · {selectedSection} · {date} ({formatNum(classStudents.length, lang)} {tr(lang, 'জন', 'students')})
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsQrScannerOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold flex items-center gap-1.5"
              >
                <ScanLine className="w-3.5 h-3.5" />
                <span>{tr(lang, 'QR স্ক্যান হাজিরা', 'Scan QR Attendance')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const allPresent: Record<string, AttendanceStatus> = {};
                  classStudents.forEach(s => { allPresent[s.id] = 'Present'; });
                  setDraftStudentMap(allPresent);
                }}
                className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold flex items-center gap-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>{tr(lang, 'সবাইকে উপস্থিত দিন', 'Mark All Present')}</span>
              </button>
              <button
                type="button"
                onClick={handleSaveStudentAttendance}
                className="px-4 py-1.5 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{tr(lang, 'হাজিরা সংরক্ষণ করুন', 'Save Attendance')}</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                  <th className="p-2">{tr(lang, 'রোল', 'Roll')}</th>
                  <th className="p-2">{tr(lang, 'শিক্ষার্থীর নাম', 'Name')}</th>
                  <th className="p-2">{tr(lang, 'উপস্থিতি অবস্থা', 'Status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                {classStudents.map(stu => {
                  const status = effectiveStudentMap[stu.id] || 'Present';
                  return (
                    <tr key={stu.id}>
                      <td className="p-2 font-mono font-bold tabular-nums">{formatNum(stu.rollNumber || '-', lang)}</td>
                      <td className="p-2 font-semibold">{lang === 'bn' ? stu.nameBn || stu.nameEn : stu.nameEn}</td>
                      <td className="p-2">
                        <div className="flex flex-wrap gap-1.5">
                          {(['Present', 'Absent', 'Late', 'Leave'] as AttendanceStatus[]).map(st => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => setDraftStudentMap(prev => ({ ...prev, [stu.id]: st }))}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                                status === st
                                  ? st === 'Present'
                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                    : st === 'Absent'
                                    ? 'bg-rose-600 text-white border-rose-600'
                                    : st === 'Late'
                                    ? 'bg-amber-600 text-white border-amber-600'
                                    : 'bg-sky-600 text-white border-sky-600'
                                  : 'bg-stone-50 dark:bg-slate-800 text-stone-600 dark:text-slate-300 border-stone-200 dark:border-slate-700'
                              }`}
                            >
                              {st}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {classStudents.length === 0 && (
                  <tr>
                    <td colSpan={3} className="p-6 text-center text-stone-400">
                      {tr(lang, 'এই শ্রেণি ও সেকশনে কোনো সক্রিয় শিক্ষার্থী নেই।', 'No active students in this class/section.')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {mode === 'student_report' && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
          <div className="flex justify-between items-center text-xs">
            <div className="font-bold">
              {selectedClass} ({selectedSection}) — {reportPeriod.toUpperCase()} ({reportMonth})
            </div>
            <div className="no-print flex gap-2">
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel(
                    `Attendance_${selectedClass}_${selectedSection}_${reportMonth}`,
                    'Attendance',
                    ['Roll', 'Name', 'Present', 'Absent', 'Late', 'Leave', 'Total Days', 'Percentage %'],
                    studentReportRows.map(r => [r.stu.rollNumber, r.stu.nameEn, r.present, r.absent, r.late, r.leave, r.total, `${r.pct}%`])
                  )
                }
                className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  exportRowsToPdf({
                    fileName: `Attendance_${selectedClass}_${reportMonth}`,
                    title: `Attendance Register — ${selectedClass} (${selectedSection})`,
                    subtitle: `${reportPeriod.toUpperCase()} · ${reportMonth}`,
                    headers: ['Roll', 'Name', 'Present', 'Absent', 'Late', 'Leave', 'Total', '%'],
                    rows: studentReportRows.map(r => [r.stu.rollNumber, r.stu.nameEn, r.present, r.absent, r.late, r.leave, r.total, `${r.pct}%`]),
                  })
                }
                className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-semibold flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> PDF
              </button>
              <button type="button" onClick={() => window.print()} className="px-3 py-1.5 rounded-lg border border-stone-200 flex items-center gap-1">
                <Printer className="w-3.5 h-3.5" /> Print
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                  <th className="p-2">Roll</th>
                  <th className="p-2">Name</th>
                  <th className="p-2 text-right">Present</th>
                  <th className="p-2 text-right">Absent</th>
                  <th className="p-2 text-right">Late</th>
                  <th className="p-2 text-right">Leave</th>
                  <th className="p-2 text-right">Percentage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                {studentReportRows.map(r => (
                  <tr key={r.stu.id}>
                    <td className="p-2 font-mono tabular-nums">{r.stu.rollNumber}</td>
                    <td className="p-2 font-semibold">{r.stu.nameEn}</td>
                    <td className="p-2 text-right font-mono tabular-nums text-emerald-700">{r.present}</td>
                    <td className="p-2 text-right font-mono tabular-nums text-rose-600">{r.absent}</td>
                    <td className="p-2 text-right font-mono tabular-nums text-amber-600">{r.late}</td>
                    <td className="p-2 text-right font-mono tabular-nums text-sky-600">{r.leave}</td>
                    <td className="p-2 text-right font-mono tabular-nums font-bold">{r.pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {mode === 'teacher_daily' && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-4">
          <div className="flex justify-between items-center text-xs">
            <span className="font-bold">{tr(lang, 'শিক্ষক ও স্টাফ দৈনিক হাজিরা', 'Daily Teacher Attendance')} · {date}</span>
            <button type="button" onClick={handleSaveTeacherAttendance} className="px-4 py-1.5 rounded-lg bg-[#145343] text-white font-bold flex items-center gap-1.5">
              <Save className="w-3.5 h-3.5" /> {tr(lang, 'সংরক্ষণ করুন', 'Save')}
            </button>
          </div>
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                <th className="p-2">ID</th>
                <th className="p-2">Name</th>
                <th className="p-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
              {staff.map(stf => {
                const status = effectiveTeacherMap[stf.id] || 'Present';
                return (
                  <tr key={stf.id}>
                    <td className="p-2 font-mono">{stf.employeeId}</td>
                    <td className="p-2 font-semibold">{stf.name}</td>
                    <td className="p-2">
                      <div className="flex gap-1.5">
                        {(['Present', 'Absent', 'Late', 'Leave'] as AttendanceStatus[]).map(st => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setDraftTeacherMap(prev => ({ ...prev, [stf.id]: st }))}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
                              status === st ? 'bg-[#145343] text-white border-[#145343]' : 'border-stone-200 dark:border-slate-700'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {mode === 'teacher_report' && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
          <div className="flex justify-between items-center text-xs">
            <span className="font-bold">{tr(lang, 'শিক্ষক উপস্থিতি পরিসংখ্যান', 'Teacher Attendance Report')}</span>
            <button
              type="button"
              onClick={() =>
                exportRowsToPdf({
                  fileName: `Teacher_Attendance_${reportMonth}`,
                  title: 'Teacher & Staff Attendance Summary',
                  subtitle: `${reportPeriod.toUpperCase()} · ${reportMonth}`,
                  headers: ['ID', 'Name', 'Present', 'Absent', 'Late', 'Leave', '%'],
                  rows: teacherReportRows.map(r => [r.staff.employeeId, r.staff.name, r.present, r.absent, r.late, r.leave, `${r.pct}%`]),
                })
              }
              className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-semibold flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" /> PDF
            </button>
          </div>
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                <th className="p-2">ID</th>
                <th className="p-2">Name</th>
                <th className="p-2 text-right">Present</th>
                <th className="p-2 text-right">Absent</th>
                <th className="p-2 text-right">Late</th>
                <th className="p-2 text-right">Leave</th>
                <th className="p-2 text-right">%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
              {teacherReportRows.map(r => (
                <tr key={r.staff.id}>
                  <td className="p-2 font-mono">{r.staff.employeeId}</td>
                  <td className="p-2 font-semibold">{r.staff.name}</td>
                  <td className="p-2 text-right font-mono tabular-nums">{r.present}</td>
                  <td className="p-2 text-right font-mono tabular-nums">{r.absent}</td>
                  <td className="p-2 text-right font-mono tabular-nums">{r.late}</td>
                  <td className="p-2 text-right font-mono tabular-nums">{r.leave}</td>
                  <td className="p-2 text-right font-mono tabular-nums font-bold">{r.pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <StudentQrScannerModal
        isOpen={isQrScannerOpen}
        onClose={() => setIsQrScannerOpen(false)}
        lang={lang}
        students={students}
        academicYear={academicYear}
        currentUser={currentUser}
        initialDate={date}
        onChanged={onChanged}
        onNotice={onNotice}
      />
    </div>
  );
};
