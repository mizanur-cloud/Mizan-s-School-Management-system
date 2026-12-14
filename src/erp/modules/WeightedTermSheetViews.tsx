import React, { useState } from 'react';
import { Download, RefreshCw, Save, Upload, UserPlus } from 'lucide-react';
import { tr } from '../i18n';
import { ComputedStudentResult, inferSubjectCategory } from '../services/resultCalculator';
import { ParsedWeightedStudentRow } from '../services/weightedResultSheetService';
import { ExamRecord, ExamSubjectConfig, SchoolProfile, StudentMarkEntry, StudentRecord } from '../types';

export type WeightedComponentField =
  | 'termFinalRaw'
  | 'monthlyTestRaw'
  | 'classTestRaw'
  | 'attendanceMark';

export function handleGridArrowKeyDown(
  e: React.KeyboardEvent<HTMLInputElement>,
  rowIndex: number,
  colKey: string,
  totalRows: number
): void {
  if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const nextRow = e.key === 'ArrowUp' ? rowIndex - 1 : rowIndex + 1;
  if (nextRow < 0 || nextRow >= totalRows) return;
  e.preventDefault();
  const target = document.querySelector<HTMLInputElement>(
    `input[data-mark-nav="${colKey}::${nextRow}"]`
  );
  if (target && !target.disabled) {
    target.focus();
    target.select();
  }
}

interface WeightedMarksEntryGridProps {
  lang: 'bn' | 'en';
  exam: ExamRecord;
  students: StudentRecord[];
  marks: StudentMarkEntry[];
  draftMarks: Record<string, StudentMarkEntry>;
  computedResults: ComputedStudentResult[];
  selectedSubjectId: string;
  unmatchedImportRows: ParsedWeightedStudentRow[];
  syncingAttendance: boolean;
  onComponentChange: (
    student: StudentRecord,
    subjectId: string,
    field: WeightedComponentField,
    val: number | undefined
  ) => void;
  onEvalMarkChange: (student: StudentRecord, subjectId: string, val: number | undefined) => void;
  onToggleAbsent: (student: StudentRecord, subjectId: string, isAbsent: boolean) => void;
  onStudentMetaChange: (
    student: StudentRecord,
    patch: { workingDays?: number; presentDays?: number; comments?: string }
  ) => void;
  onSyncAttendance: () => void;
  onSaveMarks: () => void;
  onImportSheet: (file: File) => void;
  onDownloadBlankTemplate: () => void;
  onEnrollUnmatchedStudents: () => void;
  onDismissUnmatched: () => void;
}

export const WeightedMarksEntryGrid: React.FC<WeightedMarksEntryGridProps> = ({
  lang,
  exam,
  students,
  marks,
  draftMarks,
  computedResults,
  selectedSubjectId,
  unmatchedImportRows,
  syncingAttendance,
  onComponentChange,
  onEvalMarkChange,
  onToggleAbsent,
  onStudentMetaChange,
  onSyncAttendance,
  onSaveMarks,
  onImportSheet,
  onDownloadBlankTemplate,
  onEnrollUnmatchedStudents,
  onDismissUnmatched,
}) => {
  const mainSubjects = exam.subjects.filter(s => inferSubjectCategory(s) === 'main');
  const evalSubjects = exam.subjects.filter(s => inferSubjectCategory(s) === 'evaluation');
  const resultMap = new Map(computedResults.map(r => [r.student.id, r]));
  const draftCount = Object.keys(draftMarks).length;

  const focusedSubject: ExamSubjectConfig | undefined =
    selectedSubjectId !== 'all'
      ? exam.subjects.find(s => s.id === selectedSubjectId)
      : undefined;
  const focusedCategory = focusedSubject ? inferSubjectCategory(focusedSubject) : null;

  // Subject stats for focused mode
  const focusedStats = focusedSubject
    ? (() => {
        let entered = 0;
        let passed = 0;
        let absent = 0;
        students.forEach(stu => {
          const id = `${exam.id}__${stu.id}`;
          const entry = draftMarks[id] || marks.find(m => m.id === id);
          const sm = entry?.subjectMarks[focusedSubject.id];
          const comp = resultMap.get(stu.id);
          const subRes = comp?.subjects.find(x => x.subjectId === focusedSubject.id);
          if (sm?.isAbsent) {
            absent++;
            entered++;
          } else if (
            sm &&
            (sm.termFinalRaw !== undefined ||
              sm.monthlyTestRaw !== undefined ||
              sm.classTestRaw !== undefined ||
              sm.attendanceMark !== undefined ||
              (focusedCategory === 'evaluation' && sm.total !== undefined))
          ) {
            entered++;
            if (subRes?.passed) passed++;
          }
        });
        return { total: students.length, entered, passed, absent };
      })()
    : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div>
          <div className="font-bold text-stone-900 dark:text-white">
            {exam.name} · {exam.className} ({exam.sectionName})
            {focusedSubject ? ` · ${focusedSubject.subjectName}` : ''}
          </div>
          <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
            {focusedSubject && focusedCategory === 'evaluation'
              ? tr(
                  lang,
                  `মূল্যায়ন বিষয় (${focusedSubject.subjectName}) · পূর্ণমান ${focusedSubject.fullMarks}, পাস ${focusedSubject.passMarks} · Enter বা ↓ চেপে পরের শিক্ষার্থীতে যান`,
                  `Evaluation Subject (${focusedSubject.subjectName}) · Full ${focusedSubject.fullMarks}, Pass ${focusedSubject.passMarks} · Press Enter or ↓ for next student`
                )
              : tr(
                  lang,
                  'অর্ধবার্ষিক/বার্ষিক সূত্র: TF (১০০→৬৫%) + MT (৩০→২০) + CT (২০→১০) + উপস্থিতি (৫) = ১০০ · Enter বা ↓ চেপে পরের শিক্ষার্থীতে যান',
                  'Half-Yearly / Annual Formula: TF (100→65%) + MT (30→20) + CT (20→10) + Attendance (5) = 100 · Press Enter or ↓ for next student'
                )}
          </div>
          {focusedStats && (
            <div className="text-[11px] text-stone-600 dark:text-slate-300 mt-1 flex flex-wrap items-center gap-2 tabular-nums">
              <span>{tr(lang, 'মোট শিক্ষার্থী:', 'Students:')} <strong>{focusedStats.total}</strong></span>
              <span aria-hidden="true">·</span>
              <span>{tr(lang, 'নম্বর এন্ট্রি:', 'Entered:')} <strong className="text-[#145343] dark:text-emerald-400">{focusedStats.entered}/{focusedStats.total}</strong></span>
              <span aria-hidden="true">·</span>
              <span>{tr(lang, 'পাস:', 'Passed:')} <strong className="text-emerald-700 dark:text-emerald-400">{focusedStats.passed}</strong></span>
              {focusedStats.absent > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{tr(lang, 'অনুপস্থিত:', 'Absent:')} <strong className="text-rose-600">{focusedStats.absent}</strong></span>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer font-semibold flex items-center gap-1.5 whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" />
            <span>{tr(lang, 'শিট ইমপোর্ট (CSV/Excel)', 'Import Sheet (CSV/Excel)')}</span>
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) onImportSheet(f);
                e.currentTarget.value = '';
              }}
            />
          </label>
          <button
            type="button"
            onClick={onDownloadBlankTemplate}
            className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{tr(lang, 'ফাঁকা শিট টেমপ্লেট (.xlsx)', 'Blank Sheet (.xlsx)')}</span>
          </button>
          <button
            type="button"
            disabled={syncingAttendance || students.length === 0}
            onClick={onSyncAttendance}
            className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingAttendance ? 'animate-spin' : ''}`} />
            <span>{tr(lang, 'হাজিরা → ৫ নম্বর সিঙ্ক', 'Sync Attendance (5)')}</span>
          </button>
          <button
            type="button"
            onClick={onSaveMarks}
            className="px-4 py-1.5 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center gap-1.5 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              {tr(lang, 'নম্বর সংরক্ষণ করুন', 'Save Marks')}
              {draftCount > 0 ? ` (${draftCount})` : ''}
            </span>
          </button>
        </div>
      </div>

      {unmatchedImportRows.length > 0 && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="text-amber-900 dark:text-amber-200">
            {tr(
              lang,
              `আপলোডকৃত শিটে ${unmatchedImportRows.length} জন শিক্ষার্থী পাওয়া গেছে যারা এখনো ${exam.className}-এ ভর্তি তালিকাভুক্ত নয়।`,
              `Found ${unmatchedImportRows.length} students in the uploaded sheet who are not yet enrolled in ${exam.className}.`
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onDismissUnmatched}
              className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 font-semibold text-amber-900 dark:text-amber-200"
            >
              {tr(lang, 'বাতিল', 'Dismiss')}
            </button>
            <button
              type="button"
              onClick={onEnrollUnmatchedStudents}
              className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-bold flex items-center gap-1.5"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>
                {tr(
                  lang,
                  `${unmatchedImportRows.length} জন শিক্ষার্থী যুক্ত ও ইমপোর্ট করুন`,
                  `Enroll & Import ${unmatchedImportRows.length} Students`
                )}
              </span>
            </button>
          </div>
        </div>
      )}

      {students.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 dark:border-slate-700 p-8 text-center text-xs text-stone-500 dark:text-slate-400">
          {tr(
            lang,
            'নির্বাচিত ফিল্টারে কোনো শিক্ষার্থী পাওয়া যায়নি। শ্রেণি, সেকশন বা সার্চ পরিবর্তন করুন।',
            'No matching students found for the selected filter. Adjust class, section, or search.'
          )}
        </div>
      ) : focusedSubject && focusedCategory === 'main' ? (
        /* FOCUSED SINGLE-SUBJECT TEACHER VIEW (MAIN WEIGHTED SUBJECT) */
        <div className="overflow-x-auto border border-stone-200 dark:border-slate-800 rounded-xl">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-[#145343] text-white border-b border-emerald-900">
                <th className="px-3 py-2.5 text-left w-14">{tr(lang, 'রোল', 'Roll')}</th>
                <th className="px-3 py-2.5 text-left w-28">{tr(lang, 'আইডি', 'Student ID')}</th>
                <th className="px-3 py-2.5 text-left min-w-[200px]">{tr(lang, 'শিক্ষার্থীর নাম ও সেকশন', 'Student Name & Section')}</th>
                <th className="px-2 py-2.5 text-center">
                  TF (100)
                  <div className="text-[10px] font-normal text-emerald-100">→ 65%</div>
                </th>
                <th className="px-2 py-2.5 text-center">
                  MT (30)
                  <div className="text-[10px] font-normal text-emerald-100">→ Out of 20</div>
                </th>
                <th className="px-2 py-2.5 text-center">
                  CT (20)
                  <div className="text-[10px] font-normal text-emerald-100">→ Out of 10</div>
                </th>
                <th className="px-2 py-2.5 text-center">
                  Att (5)
                  <div className="text-[10px] font-normal text-emerald-100">Max 5</div>
                </th>
                <th className="px-3 py-2.5 text-right">{tr(lang, 'বিষয় মোট', 'Subject Total')}</th>
                <th className="px-3 py-2.5 text-center">{tr(lang, 'জিপি / গ্রেড', 'GP · Grade')}</th>
                <th className="px-2 py-2.5 text-center">{tr(lang, 'অনুপস্থিত', 'Absent')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200 dark:divide-slate-800">
              {students.map((stu, idx) => {
                const entryId = `${exam.id}__${stu.id}`;
                const entry = draftMarks[entryId] || marks.find(m => m.id === entryId);
                const sm = entry?.subjectMarks[focusedSubject.id];
                const comp = resultMap.get(stu.id);
                const subRes = comp?.mainSubjects.find(x => x.subjectId === focusedSubject.id);
                const disabled = Boolean(sm?.isAbsent);

                return (
                  <tr
                    key={stu.id}
                    className="bg-white dark:bg-[#141a20] hover:bg-stone-50 dark:hover:bg-slate-900/60"
                  >
                    <td className="px-3 py-2 font-mono tabular-nums font-bold text-stone-700 dark:text-slate-200">
                      {stu.rollNumber || idx + 1}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums font-semibold text-[#145343] dark:text-emerald-400">
                      {stu.studentId}
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-stone-900 dark:text-white">{stu.nameEn}</div>
                      <div className="text-[11px] text-stone-500 dark:text-slate-400">
                        {stu.sectionName}{stu.nameBn && stu.nameBn !== stu.nameEn ? ` · ${stu.nameBn}` : ''}
                      </div>
                    </td>

                    <td className="px-2 py-2 text-center">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.5"
                        data-mark-nav={`tf::${idx}`}
                        disabled={disabled}
                        value={disabled ? '' : (sm?.termFinalRaw ?? '')}
                        onKeyDown={e => handleGridArrowKeyDown(e, idx, 'tf', students.length)}
                        onChange={e =>
                          onComponentChange(
                            stu,
                            focusedSubject.id,
                            'termFinalRaw',
                            e.target.value === '' ? undefined : Number(e.target.value)
                          )
                        }
                        className="w-20 px-2 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center focus:outline-none focus:ring-2 focus:ring-[#145343]"
                      />
                      <div className="text-[10px] font-mono tabular-nums text-stone-500 mt-0.5">
                        65%: {subRes && !subRes.isAbsent ? (subRes.termFinal65 ?? 0).toFixed(2) : '0.00'}
                      </div>
                    </td>

                    <td className="px-2 py-2 text-center">
                      <input
                        type="number"
                        min={0}
                        max={30}
                        step="0.5"
                        data-mark-nav={`mt::${idx}`}
                        disabled={disabled}
                        value={disabled ? '' : (sm?.monthlyTestRaw ?? '')}
                        onKeyDown={e => handleGridArrowKeyDown(e, idx, 'mt', students.length)}
                        onChange={e =>
                          onComponentChange(
                            stu,
                            focusedSubject.id,
                            'monthlyTestRaw',
                            e.target.value === '' ? undefined : Number(e.target.value)
                          )
                        }
                        className="w-20 px-2 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center focus:outline-none focus:ring-2 focus:ring-[#145343]"
                      />
                      <div className="text-[10px] font-mono tabular-nums text-stone-500 mt-0.5">
                        /20: {subRes && !subRes.isAbsent ? (subRes.monthlyTest20 ?? 0).toFixed(2) : '0.00'}
                      </div>
                    </td>

                    <td className="px-2 py-2 text-center">
                      <input
                        type="number"
                        min={0}
                        max={20}
                        step="0.5"
                        data-mark-nav={`ct::${idx}`}
                        disabled={disabled}
                        value={disabled ? '' : (sm?.classTestRaw ?? '')}
                        onKeyDown={e => handleGridArrowKeyDown(e, idx, 'ct', students.length)}
                        onChange={e =>
                          onComponentChange(
                            stu,
                            focusedSubject.id,
                            'classTestRaw',
                            e.target.value === '' ? undefined : Number(e.target.value)
                          )
                        }
                        className="w-20 px-2 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center focus:outline-none focus:ring-2 focus:ring-[#145343]"
                      />
                      <div className="text-[10px] font-mono tabular-nums text-stone-500 mt-0.5">
                        /10: {subRes && !subRes.isAbsent ? (subRes.classTest10 ?? 0).toFixed(2) : '0.00'}
                      </div>
                    </td>

                    <td className="px-2 py-2 text-center">
                      <input
                        type="number"
                        min={0}
                        max={5}
                        step="0.25"
                        data-mark-nav={`att::${idx}`}
                        disabled={disabled}
                        value={disabled ? '' : (sm?.attendanceMark ?? '')}
                        onKeyDown={e => handleGridArrowKeyDown(e, idx, 'att', students.length)}
                        onChange={e =>
                          onComponentChange(
                            stu,
                            focusedSubject.id,
                            'attendanceMark',
                            e.target.value === '' ? undefined : Number(e.target.value)
                          )
                        }
                        className="w-16 px-2 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center focus:outline-none focus:ring-2 focus:ring-[#145343]"
                      />
                    </td>

                    <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-sm">
                      <span className={subRes && !subRes.passed ? 'text-rose-600 dark:text-rose-400' : 'text-stone-900 dark:text-white'}>
                        {subRes?.isAbsent ? 'AB' : (subRes?.obtained ?? 0).toFixed(2)}
                      </span>
                    </td>

                    <td className="px-3 py-2 text-center font-mono tabular-nums font-bold">
                      <span className={subRes?.letter === 'F' ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'}>
                        {subRes ? `${subRes.gpa.toFixed(1)} · ${subRes.letter}` : '0.0 · F'}
                      </span>
                    </td>

                    <td className="px-2 py-2 text-center">
                      <label className="inline-flex items-center gap-1 text-rose-600 cursor-pointer font-semibold">
                        <input
                          type="checkbox"
                          checked={Boolean(sm?.isAbsent)}
                          onChange={e => onToggleAbsent(stu, focusedSubject.id, e.target.checked)}
                        />
                        AB
                      </label>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : focusedSubject && focusedCategory === 'evaluation' ? (
        /* FOCUSED SINGLE-SUBJECT TEACHER VIEW (EVALUATION SUBJECT: ES & GK / RELIGION / ARTS) */
        <div className="overflow-x-auto border border-stone-200 dark:border-slate-800 rounded-xl">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-800 text-white border-b border-slate-700">
                <th className="px-3 py-2.5 text-left w-14">{tr(lang, 'রোল', 'Roll')}</th>
                <th className="px-3 py-2.5 text-left w-28">{tr(lang, 'আইডি', 'Student ID')}</th>
                <th className="px-3 py-2.5 text-left min-w-[200px]">{tr(lang, 'শিক্ষার্থীর নাম ও সেকশন', 'Student Name & Section')}</th>
                <th className="px-3 py-2.5 text-center">
                  {focusedSubject.subjectName} Marks ({focusedSubject.fullMarks})
                </th>
                <th className="px-3 py-2.5 text-center">{tr(lang, 'গ্রেড পয়েন্ট', 'Grade Point')}</th>
                <th className="px-3 py-2.5 text-center">{tr(lang, 'লেটার গ্রেড', 'Grade')}</th>
                <th className="px-3 py-2.5 text-center">{tr(lang, 'অবস্থা', 'Status')}</th>
                <th className="px-3 py-2.5 text-center">{tr(lang, 'অনুপস্থিত', 'Absent')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200 dark:divide-slate-800">
              {students.map((stu, idx) => {
                const entryId = `${exam.id}__${stu.id}`;
                const entry = draftMarks[entryId] || marks.find(m => m.id === entryId);
                const sm = entry?.subjectMarks[focusedSubject.id];
                const comp = resultMap.get(stu.id);
                const evRes = comp?.evaluationSubjects.find(x => x.subjectId === focusedSubject.id);
                const disabled = Boolean(sm?.isAbsent);

                return (
                  <tr
                    key={stu.id}
                    className="bg-white dark:bg-[#141a20] hover:bg-stone-50 dark:hover:bg-slate-900/60"
                  >
                    <td className="px-3 py-2 font-mono tabular-nums font-bold">{stu.rollNumber || idx + 1}</td>
                    <td className="px-3 py-2 font-mono tabular-nums font-semibold text-[#145343] dark:text-emerald-400">
                      {stu.studentId}
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-stone-900 dark:text-white">{stu.nameEn}</div>
                      <div className="text-[11px] text-stone-500 dark:text-slate-400">{stu.sectionName}</div>
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        type="number"
                        min={0}
                        max={focusedSubject.fullMarks}
                        step="0.5"
                        data-mark-nav={`eval::${idx}`}
                        disabled={disabled}
                        value={disabled ? '' : (sm?.total !== undefined ? sm.total : '')}
                        onKeyDown={e => handleGridArrowKeyDown(e, idx, 'eval', students.length)}
                        onChange={e =>
                          onEvalMarkChange(
                            stu,
                            focusedSubject.id,
                            e.target.value === '' ? undefined : Number(e.target.value)
                          )
                        }
                        className="w-24 px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center focus:outline-none focus:ring-2 focus:ring-[#145343]"
                      />
                    </td>
                    <td className="px-3 py-2 text-center font-mono tabular-nums font-bold">
                      {evRes ? evRes.gpa.toFixed(1) : '0.0'}
                    </td>
                    <td className={`px-3 py-2 text-center font-bold ${evRes?.letter === 'F' ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'}`}>
                      {evRes?.letter ?? 'F'}
                    </td>
                    <td className={`px-3 py-2 text-center font-semibold ${evRes?.evalStatus === 'Pass' ? 'text-emerald-700' : evRes?.evalStatus === 'Fail' ? 'text-rose-600' : 'text-stone-400'}`}>
                      {disabled ? 'Absent' : (evRes?.evalStatus || '-')}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <label className="inline-flex items-center gap-1 text-rose-600 cursor-pointer font-semibold">
                        <input
                          type="checkbox"
                          checked={Boolean(sm?.isAbsent)}
                          onChange={e => onToggleAbsent(stu, focusedSubject.id, e.target.checked)}
                        />
                        AB
                      </label>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        /* FULL MULTI-SUBJECT MATRIX ('all') */
        <div className="overflow-x-auto border border-stone-200 dark:border-slate-800 rounded-xl">
          <table className="w-max min-w-full text-[11px] border-collapse">
            <thead>
              <tr className="bg-stone-100 dark:bg-slate-900 text-stone-800 dark:text-slate-200 border-b border-stone-200 dark:border-slate-800">
                <th colSpan={3} className="sticky left-0 z-20 bg-stone-100 dark:bg-slate-900 px-3 py-2 text-left font-bold border-r border-stone-200 dark:border-slate-800">
                  {tr(lang, 'শিক্ষার্থী পরিচিতি', 'Student Info')}
                </th>
                {mainSubjects.map(sub => (
                  <th
                    key={sub.id}
                    colSpan={5}
                    className="px-2 py-2 text-center font-bold bg-[#145343] text-white border-r border-emerald-900/50"
                  >
                    {sub.subjectName.toUpperCase()}
                  </th>
                ))}
                <th colSpan={3} className="px-2 py-2 text-center font-bold bg-slate-800 text-white border-r border-slate-700">
                  {tr(lang, 'হাজিরা ও মন্তব্য', 'Attendance & Remarks')}
                </th>
                {evalSubjects.map(sub => (
                  <th
                    key={sub.id}
                    colSpan={2}
                    className="px-2 py-2 text-center font-bold bg-slate-700 text-white border-r border-slate-600"
                  >
                    {sub.subjectName}
                  </th>
                ))}
                <th colSpan={3} className="px-2 py-2 text-center font-bold bg-stone-900 text-white">
                  {tr(lang, 'চূড়ান্ত ফলাফল', 'Live Result')}
                </th>
              </tr>

              <tr className="bg-stone-50 dark:bg-slate-900/80 text-stone-600 dark:text-slate-300 border-b border-stone-200 dark:border-slate-800">
                <th className="sticky left-0 z-20 bg-stone-50 dark:bg-slate-900 px-2 py-1.5 text-left w-12 min-w-[48px] border-r border-stone-200 dark:border-slate-800">
                  Roll
                </th>
                <th className="sticky left-12 z-20 bg-stone-50 dark:bg-slate-900 px-2 py-1.5 text-left w-24 min-w-[96px] border-r border-stone-200 dark:border-slate-800">
                  ID
                </th>
                <th className="sticky left-36 z-20 bg-stone-50 dark:bg-slate-900 px-2 py-1.5 text-left min-w-[170px] border-r border-stone-300 dark:border-slate-700">
                  Name
                </th>

                {mainSubjects.map(sub => (
                  <React.Fragment key={sub.id}>
                    <th className="px-1.5 py-1.5 text-center w-16">
                      TF (100)
                      <div className="text-[9px] font-normal text-stone-400">65%</div>
                    </th>
                    <th className="px-1.5 py-1.5 text-center w-16">
                      MT (30)
                      <div className="text-[9px] font-normal text-stone-400">/20</div>
                    </th>
                    <th className="px-1.5 py-1.5 text-center w-16">
                      CT (20)
                      <div className="text-[9px] font-normal text-stone-400">/10</div>
                    </th>
                    <th className="px-1.5 py-1.5 text-center w-14">
                      Att (5)
                      <div className="text-[9px] font-normal text-stone-400">max 5</div>
                    </th>
                    <th className="px-2 py-1.5 text-center w-24 border-r border-stone-200 dark:border-slate-800">
                      Total / Gr
                    </th>
                  </React.Fragment>
                ))}

                <th className="px-1.5 py-1.5 text-center w-16">Work Day</th>
                <th className="px-1.5 py-1.5 text-center w-16">Pres Day</th>
                <th className="px-1.5 py-1.5 text-left min-w-[120px] border-r border-stone-200 dark:border-slate-800">Comments</th>

                {evalSubjects.map(sub => (
                  <React.Fragment key={sub.id}>
                    <th className="px-1.5 py-1.5 text-center w-16">Marks</th>
                    <th className="px-1.5 py-1.5 text-center w-20 border-r border-stone-200 dark:border-slate-800">Gr / St</th>
                  </React.Fragment>
                ))}

                <th className="px-2 py-1.5 text-right w-20">Total Mark</th>
                <th className="px-2 py-1.5 text-center w-14">GPA</th>
                <th className="px-2 py-1.5 text-center w-16">Grade</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-stone-200 dark:divide-slate-800">
              {students.map((stu, idx) => {
                const entryId = `${exam.id}__${stu.id}`;
                const entry = draftMarks[entryId] || marks.find(m => m.id === entryId);
                const computed = resultMap.get(stu.id);

                return (
                  <tr
                    key={stu.id}
                    className="bg-white dark:bg-[#141a20] hover:bg-stone-50/90 dark:hover:bg-slate-900/50"
                  >
                    <td className="sticky left-0 z-10 bg-inherit px-2 py-1.5 w-12 min-w-[48px] font-mono tabular-nums font-bold border-r border-stone-200 dark:border-slate-800">
                      {stu.rollNumber || idx + 1}
                    </td>
                    <td className="sticky left-12 z-10 bg-inherit px-2 py-1.5 w-24 min-w-[96px] font-mono tabular-nums text-stone-600 dark:text-slate-300 border-r border-stone-200 dark:border-slate-800">
                      {stu.studentId}
                    </td>
                    <td className="sticky left-36 z-10 bg-inherit px-2 py-1.5 font-semibold text-stone-900 dark:text-white border-r border-stone-300 dark:border-slate-700">
                      <div className="truncate max-w-[165px]" title={stu.nameEn}>{stu.nameEn}</div>
                      <div className="text-[10px] font-normal text-stone-400">{stu.sectionName}</div>
                    </td>

                    {mainSubjects.map(sub => {
                      const sm = entry?.subjectMarks[sub.id];
                      const subRes = computed?.mainSubjects.find(x => x.subjectId === sub.id);
                      const disabled = Boolean(sm?.isAbsent);

                      return (
                        <React.Fragment key={sub.id}>
                          <td className="p-1 text-center align-top">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step="0.5"
                              data-mark-nav={`m-${sub.id}-tf::${idx}`}
                              disabled={disabled}
                              value={disabled ? '' : (sm?.termFinalRaw ?? '')}
                              onKeyDown={e => handleGridArrowKeyDown(e, idx, `m-${sub.id}-tf`, students.length)}
                              onChange={e =>
                                onComponentChange(
                                  stu,
                                  sub.id,
                                  'termFinalRaw',
                                  e.target.value === '' ? undefined : Number(e.target.value)
                                )
                              }
                              className="w-14 px-1 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center"
                            />
                            <div className="text-[9px] font-mono tabular-nums text-stone-500 mt-0.5">
                              {subRes && !subRes.isAbsent ? (subRes.termFinal65 ?? 0).toFixed(2) : '0.00'}
                            </div>
                          </td>

                          <td className="p-1 text-center align-top">
                            <input
                              type="number"
                              min={0}
                              max={30}
                              step="0.5"
                              data-mark-nav={`m-${sub.id}-mt::${idx}`}
                              disabled={disabled}
                              value={disabled ? '' : (sm?.monthlyTestRaw ?? '')}
                              onKeyDown={e => handleGridArrowKeyDown(e, idx, `m-${sub.id}-mt`, students.length)}
                              onChange={e =>
                                onComponentChange(
                                  stu,
                                  sub.id,
                                  'monthlyTestRaw',
                                  e.target.value === '' ? undefined : Number(e.target.value)
                                )
                              }
                              className="w-14 px-1 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center"
                            />
                            <div className="text-[9px] font-mono tabular-nums text-stone-500 mt-0.5">
                              {subRes && !subRes.isAbsent ? (subRes.monthlyTest20 ?? 0).toFixed(2) : '0.00'}
                            </div>
                          </td>

                          <td className="p-1 text-center align-top">
                            <input
                              type="number"
                              min={0}
                              max={20}
                              step="0.5"
                              data-mark-nav={`m-${sub.id}-ct::${idx}`}
                              disabled={disabled}
                              value={disabled ? '' : (sm?.classTestRaw ?? '')}
                              onKeyDown={e => handleGridArrowKeyDown(e, idx, `m-${sub.id}-ct`, students.length)}
                              onChange={e =>
                                onComponentChange(
                                  stu,
                                  sub.id,
                                  'classTestRaw',
                                  e.target.value === '' ? undefined : Number(e.target.value)
                                )
                              }
                              className="w-14 px-1 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center"
                            />
                            <div className="text-[9px] font-mono tabular-nums text-stone-500 mt-0.5">
                              {subRes && !subRes.isAbsent ? (subRes.classTest10 ?? 0).toFixed(2) : '0.00'}
                            </div>
                          </td>

                          <td className="p-1 text-center align-top">
                            <input
                              type="number"
                              min={0}
                              max={5}
                              step="0.25"
                              data-mark-nav={`m-${sub.id}-att::${idx}`}
                              disabled={disabled}
                              value={disabled ? '' : (sm?.attendanceMark ?? '')}
                              onKeyDown={e => handleGridArrowKeyDown(e, idx, `m-${sub.id}-att`, students.length)}
                              onChange={e =>
                                onComponentChange(
                                  stu,
                                  sub.id,
                                  'attendanceMark',
                                  e.target.value === '' ? undefined : Number(e.target.value)
                                )
                              }
                              className="w-12 px-1 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center"
                            />
                          </td>

                          <td className="px-2 py-1 text-center border-r border-stone-200 dark:border-slate-800 align-top">
                            <div
                              className={`font-mono tabular-nums font-bold ${
                                subRes && !subRes.passed ? 'text-rose-600 dark:text-rose-400' : 'text-stone-900 dark:text-white'
                              }`}
                            >
                              {subRes?.isAbsent ? 'AB' : (subRes?.obtained ?? 0).toFixed(2)}
                            </div>
                            <div className="text-[10px] font-mono tabular-nums text-stone-500">
                              {subRes ? `${subRes.gpa.toFixed(1)} · ${subRes.letter}` : '0 · F'}
                            </div>
                            <label className="inline-flex items-center gap-0.5 text-[9px] text-rose-600 cursor-pointer mt-0.5">
                              <input
                                type="checkbox"
                                checked={Boolean(sm?.isAbsent)}
                                onChange={e => onToggleAbsent(stu, sub.id, e.target.checked)}
                              />
                              AB
                            </label>
                          </td>
                        </React.Fragment>
                      );
                    })}

                    <td className="p-1 text-center align-top">
                      <input
                        type="number"
                        min={0}
                        value={entry?.workingDays ?? ''}
                        onChange={e =>
                          onStudentMetaChange(stu, {
                            workingDays: e.target.value === '' ? undefined : Number(e.target.value),
                          })
                        }
                        className="w-14 px-1 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center"
                      />
                    </td>
                    <td className="p-1 text-center align-top">
                      <input
                        type="number"
                        min={0}
                        value={entry?.presentDays ?? ''}
                        onChange={e =>
                          onStudentMetaChange(stu, {
                            presentDays: e.target.value === '' ? undefined : Number(e.target.value),
                          })
                        }
                        className="w-14 px-1 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center"
                      />
                    </td>
                    <td className="p-1 border-r border-stone-200 dark:border-slate-800 align-top">
                      <input
                        type="text"
                        value={entry?.comments ?? ''}
                        onChange={e => onStudentMetaChange(stu, { comments: e.target.value })}
                        placeholder="Remarks..."
                        className="w-28 px-1.5 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                      />
                    </td>

                    {evalSubjects.map(sub => {
                      const sm = entry?.subjectMarks[sub.id];
                      const evRes = computed?.evaluationSubjects.find(x => x.subjectId === sub.id);
                      return (
                        <React.Fragment key={sub.id}>
                          <td className="p-1 text-center align-top">
                            <input
                              type="number"
                              min={0}
                              max={sub.fullMarks}
                              value={sm?.total !== undefined && !sm.isAbsent ? sm.total : ''}
                              onChange={e =>
                                onEvalMarkChange(
                                  stu,
                                  sub.id,
                                  e.target.value === '' ? undefined : Number(e.target.value)
                                )
                              }
                              className="w-14 px-1 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-center"
                            />
                          </td>
                          <td className="px-1.5 py-1 text-center border-r border-stone-200 dark:border-slate-800 align-top font-mono tabular-nums">
                            <div className={evRes?.letter === 'F' ? 'text-rose-600 font-bold' : 'font-bold text-emerald-700'}>
                              {evRes ? `${evRes.gpa} · ${evRes.letter}` : '0 · F'}
                            </div>
                            {evRes?.evalStatus && (
                              <div className={`text-[9px] font-sans ${evRes.evalStatus === 'Pass' ? 'text-emerald-700' : 'text-rose-600'}`}>
                                {evRes.evalStatus}
                              </div>
                            )}
                          </td>
                        </React.Fragment>
                      );
                    })}

                    <td className="px-2 py-1.5 text-right font-mono tabular-nums font-bold">
                      {(computed?.totalObtained ?? 0).toFixed(2)}
                    </td>
                    <td className={`px-2 py-1.5 text-center font-mono tabular-nums font-bold ${computed?.passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {computed?.passed ? computed.gpa.toFixed(2) : 'Fail'}
                    </td>
                    <td className={`px-2 py-1.5 text-center font-bold ${computed?.passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {computed?.passed ? computed.letterGrade : 'Fail'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

interface WeightedTabulationTableProps {
  lang: 'bn' | 'en';
  exam: ExamRecord;
  profile: SchoolProfile;
  results: ComputedStudentResult[];
  onExportExcel: () => void;
  onExportWord: () => void;
  onExportPdf: () => void;
}

export const WeightedTabulationTable: React.FC<WeightedTabulationTableProps> = ({
  lang,
  exam,
  profile,
  results,
  onExportExcel,
  onExportWord,
  onExportPdf,
}) => {
  const [viewMode, setViewMode] = useState<'full' | 'compact'>('full');
  const mainConfigs = exam.subjects.filter(s => inferSubjectCategory(s) === 'main');
  const evalConfigs = exam.subjects.filter(s => inferSubjectCategory(s) === 'evaluation');

  return (
    <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div>
          <div className="font-bold text-stone-900 dark:text-white">
            {profile.nameEn} — {exam.name} ({tr(lang, 'ট্যাবুলেশন ও মেধাতালিকা', 'Tabulation Sheet & Merit List')})
          </div>
          <div className="text-[11px] text-stone-500 dark:text-slate-400">
            {exam.className} · {exam.sectionName} · {tr(lang, '৬৫% TF + ২০ MT + ১০ CT + ৫ উপস্থিতি', '65% TF + 20 MT + 10 CT + 5 Attendance')}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-0.5 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setViewMode('full')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                viewMode === 'full'
                  ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs'
                  : 'text-stone-600 dark:text-slate-300'
              }`}
            >
              {tr(lang, 'পূর্ণ শিট ফরম্যাট', 'Full Sheet Format')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('compact')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                viewMode === 'compact'
                  ? 'bg-white dark:bg-slate-700 text-[#145343] dark:text-emerald-300 shadow-2xs'
                  : 'text-stone-600 dark:text-slate-300'
              }`}
            >
              {tr(lang, 'সংক্ষিপ্ত ভিউ', 'Compact Summary')}
            </button>
          </div>

          <button
            type="button"
            onClick={onExportExcel}
            className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold flex items-center gap-1 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" /> Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={onExportWord}
            className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold flex items-center gap-1 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" /> Word
          </button>
          <button
            type="button"
            onClick={onExportPdf}
            className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-semibold flex items-center gap-1 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" /> PDF
          </button>
        </div>
      </div>

      {viewMode === 'compact' ? (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-stone-200 dark:border-slate-800 text-stone-500">
                <th className="p-2">Sl.</th>
                <th className="p-2">ID</th>
                <th className="p-2">Name</th>
                <th className="p-2">Section</th>
                {mainConfigs.map(s => (
                  <th key={s.id} className="p-2 text-right">{s.subjectName}</th>
                ))}
                <th className="p-2 text-right">TOTAL MARK</th>
                <th className="p-2 text-center">GPA</th>
                <th className="p-2 text-center">Letter Grade</th>
                <th className="p-2 text-center">Position</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
              {results.map((r, idx) => (
                <tr key={r.student.id}>
                  <td className="p-2 font-mono tabular-nums font-bold">{r.student.rollNumber || idx + 1}</td>
                  <td className="p-2 font-mono tabular-nums">{r.student.studentId}</td>
                  <td className="p-2 font-semibold">{r.student.nameEn}</td>
                  <td className="p-2">{r.student.sectionName}</td>
                  {mainConfigs.map(sub => {
                    const s = r.mainSubjects.find(x => x.subjectId === sub.id);
                    return (
                      <td
                        key={sub.id}
                        className={`p-2 text-right font-mono tabular-nums ${
                          !s?.passed ? 'text-rose-600 font-bold' : ''
                        }`}
                      >
                        {s?.isAbsent ? 'AB' : `${(s?.obtained ?? 0).toFixed(2)} (${s?.letter ?? 'F'})`}
                      </td>
                    );
                  })}
                  <td className="p-2 text-right font-mono tabular-nums font-bold">{r.totalObtained.toFixed(2)}</td>
                  <td className={`p-2 text-center font-mono tabular-nums font-bold ${r.passed ? 'text-emerald-700' : 'text-rose-600'}`}>
                    {r.passed ? r.gpa.toFixed(2) : 'Fail'}
                  </td>
                  <td className={`p-2 text-center font-bold ${r.passed ? 'text-emerald-700' : 'text-rose-600'}`}>
                    {r.passed ? r.letterGrade : 'Fail'}
                  </td>
                  <td className="p-2 text-center font-mono tabular-nums font-bold">
                    {r.passed ? (r.meritPosition ?? '-') : '(Fail)'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto border border-stone-200 dark:border-slate-800 rounded-lg">
          <table className="w-max min-w-full text-[11px] border-collapse">
            <thead>
              <tr className="border-b border-stone-300 dark:border-slate-700">
                <th colSpan={4} className="sticky left-0 z-20 bg-stone-100 dark:bg-slate-900 p-1.5 border-r border-stone-300 dark:border-slate-700" />
                {mainConfigs.map(sub => (
                  <th
                    key={sub.id}
                    colSpan={10}
                    className="p-1.5 text-center font-bold bg-[#145343] text-white border-r border-emerald-900"
                  >
                    {sub.subjectName.toUpperCase()}
                  </th>
                ))}
                <th colSpan={6} className="p-1.5 text-center font-bold bg-stone-800 text-white border-r border-stone-700">
                  {tr(lang, 'ফলাফল ও উপস্থিতি', 'RESULT & ATTENDANCE')}
                </th>
                {evalConfigs.map(sub => (
                  <th
                    key={sub.id}
                    colSpan={4}
                    className="p-1.5 text-center font-bold bg-slate-700 text-white border-r border-slate-600"
                  >
                    {sub.subjectName}
                  </th>
                ))}
                <th colSpan={3} className="p-1.5 text-center font-bold bg-stone-200 dark:bg-slate-800 text-stone-800 dark:text-slate-200">
                  {tr(lang, 'অভিভাবক ও মন্তব্য', 'GUARDIAN & REMARKS')}
                </th>
              </tr>

              <tr className="bg-stone-50 dark:bg-slate-900 text-stone-700 dark:text-slate-300 border-b border-stone-300 dark:border-slate-700 whitespace-nowrap">
                <th className="sticky left-0 z-20 bg-stone-50 dark:bg-slate-900 px-2 py-1.5 w-12 min-w-[48px] text-left border-r border-stone-200 dark:border-slate-800">Sl. No</th>
                <th className="sticky left-12 z-20 bg-stone-50 dark:bg-slate-900 px-2 py-1.5 w-[88px] min-w-[88px] text-left border-r border-stone-200 dark:border-slate-800">ID</th>
                <th className="sticky left-[136px] z-20 bg-stone-50 dark:bg-slate-900 px-2 py-1.5 text-left min-w-[165px] border-r border-stone-200 dark:border-slate-800">Name</th>
                <th className="px-2 py-1.5 text-left border-r border-stone-300 dark:border-slate-700">SECTION</th>

                {mainConfigs.map(sub => (
                  <React.Fragment key={sub.id}>
                    <th className="px-1.5 py-1.5 text-right">{sub.subjectName}</th>
                    <th className="px-1.5 py-1.5 text-right">TF 65%</th>
                    <th className="px-1.5 py-1.5 text-right">Monthly Test</th>
                    <th className="px-1.5 py-1.5 text-right">MT Out of 20</th>
                    <th className="px-1.5 py-1.5 text-right">Class Test</th>
                    <th className="px-1.5 py-1.5 text-right">CT Out of 10</th>
                    <th className="px-1.5 py-1.5 text-right">Attendance</th>
                    <th className="px-1.5 py-1.5 text-right font-bold">Total</th>
                    <th className="px-1.5 py-1.5 text-center">Grade Point</th>
                    <th className="px-1.5 py-1.5 text-center border-r border-stone-300 dark:border-slate-700">Grade</th>
                  </React.Fragment>
                ))}

                <th className="px-2 py-1.5 text-right font-bold">TOTAL MARK</th>
                <th className="px-2 py-1.5 text-center font-bold">GPA</th>
                <th className="px-2 py-1.5 text-center font-bold">Letter Grade</th>
                <th className="px-2 py-1.5 text-center font-bold">Position</th>
                <th className="px-2 py-1.5 text-right">WORKING DAY</th>
                <th className="px-2 py-1.5 text-right border-r border-stone-300 dark:border-slate-700">PRESENT DAY</th>

                {evalConfigs.map(sub => (
                  <React.Fragment key={sub.id}>
                    <th className="px-1.5 py-1.5 text-right">{sub.subjectName} MARKS</th>
                    <th className="px-1.5 py-1.5 text-center">Grade Point</th>
                    <th className="px-1.5 py-1.5 text-center">Grade</th>
                    <th className="px-1.5 py-1.5 text-center border-r border-stone-300 dark:border-slate-700">Status</th>
                  </React.Fragment>
                ))}

                <th className="px-2 py-1.5 text-left">COMMENTS</th>
                <th className="px-2 py-1.5 text-left">FATHERS NAME</th>
                <th className="px-2 py-1.5 text-left">MOTHERS NAME</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-stone-200 dark:divide-slate-800 whitespace-nowrap">
              {results.map((r, idx) => (
                <tr key={r.student.id} className="bg-white dark:bg-[#141a20] hover:bg-stone-50 dark:hover:bg-slate-900/60">
                  <td className="sticky left-0 z-10 bg-inherit px-2 py-1.5 w-12 min-w-[48px] font-mono tabular-nums font-bold border-r border-stone-200 dark:border-slate-800">
                    {r.student.rollNumber || idx + 1}
                  </td>
                  <td className="sticky left-12 z-10 bg-inherit px-2 py-1.5 w-[88px] min-w-[88px] font-mono tabular-nums border-r border-stone-200 dark:border-slate-800">
                    {r.student.studentId}
                  </td>
                  <td className="sticky left-[136px] z-10 bg-inherit px-2 py-1.5 font-semibold border-r border-stone-200 dark:border-slate-800">
                    {r.student.nameEn}
                  </td>
                  <td className="px-2 py-1.5 border-r border-stone-300 dark:border-slate-700">{r.student.sectionName}</td>

                  {mainConfigs.map(sub => {
                    const s = r.mainSubjects.find(x => x.subjectId === sub.id);
                    const isF = !s || !s.passed;
                    return (
                      <React.Fragment key={sub.id}>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums text-stone-600 dark:text-slate-300">
                          {s && !s.isAbsent && s.termFinalRaw ? s.termFinalRaw : ''}
                        </td>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">
                          {s && !s.isAbsent ? (s.termFinal65 ?? 0) : 0}
                        </td>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums text-stone-600 dark:text-slate-300">
                          {s && !s.isAbsent && s.monthlyTestRaw ? s.monthlyTestRaw : ''}
                        </td>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">
                          {s && !s.isAbsent ? (s.monthlyTest20 ?? 0).toFixed(2) : '0.00'}
                        </td>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums text-stone-600 dark:text-slate-300">
                          {s && !s.isAbsent && s.classTestRaw ? s.classTestRaw : ''}
                        </td>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">
                          {s && !s.isAbsent ? (s.classTest10 ?? 0) : 0}
                        </td>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">
                          {s && !s.isAbsent && s.attendanceMark ? s.attendanceMark : ''}
                        </td>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums font-bold">
                          {s?.isAbsent ? 'AB' : (s?.obtained ?? 0).toFixed(2)}
                        </td>
                        <td className="px-1.5 py-1.5 text-center font-mono tabular-nums">
                          {s ? s.gpa : 0}
                        </td>
                        <td
                          className={`px-1.5 py-1.5 text-center font-bold border-r border-stone-300 dark:border-slate-700 ${
                            isF ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {s?.letter ?? 'F'}
                        </td>
                      </React.Fragment>
                    );
                  })}

                  <td className="px-2 py-1.5 text-right font-mono tabular-nums font-bold bg-stone-50/70 dark:bg-slate-900/40">
                    {r.totalObtained.toFixed(2)}
                  </td>
                  <td
                    className={`px-2 py-1.5 text-center font-mono tabular-nums font-bold ${
                      r.passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                    }`}
                  >
                    {r.passed ? r.gpa.toFixed(2) : 'Fail'}
                  </td>
                  <td
                    className={`px-2 py-1.5 text-center font-bold ${
                      r.passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                    }`}
                  >
                    {r.passed ? r.letterGrade : 'Fail'}
                  </td>
                  <td className="px-2 py-1.5 text-center font-mono tabular-nums font-bold">
                    {r.passed ? (r.meritPosition ?? '-') : '(Fail)'}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.workingDays ?? ''}</td>
                  <td className="px-2 py-1.5 text-right font-mono tabular-nums border-r border-stone-300 dark:border-slate-700">
                    {r.presentDays ?? ''}
                  </td>

                  {evalConfigs.map(sub => {
                    const ev = r.evaluationSubjects.find(x => x.subjectId === sub.id);
                    return (
                      <React.Fragment key={sub.id}>
                        <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">
                          {ev && ev.hasExplicitMark && !ev.isAbsent ? ev.obtained : ''}
                        </td>
                        <td className="px-1.5 py-1.5 text-center font-mono tabular-nums">{ev?.gpa ?? 0}</td>
                        <td className={`px-1.5 py-1.5 text-center font-bold ${ev?.letter === 'F' ? 'text-rose-600' : 'text-emerald-700'}`}>
                          {ev?.letter ?? 'F'}
                        </td>
                        <td className="px-1.5 py-1.5 text-center border-r border-stone-300 dark:border-slate-700">
                          {ev?.evalStatus ?? ''}
                        </td>
                      </React.Fragment>
                    );
                  })}

                  <td className="px-2 py-1.5 text-left">{r.comments ?? ''}</td>
                  <td className="px-2 py-1.5 text-left">{r.student.fatherName || ''}</td>
                  <td className="px-2 py-1.5 text-left">{r.student.motherName || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
