import React, { useMemo, useState } from 'react';
import { Award, BarChart3, CheckCircle2, PieChart, TrendingUp, Users, X } from 'lucide-react';
import { formatNum, tr } from '../i18n';
import { ComputedStudentResult, inferSubjectCategory, isWeightedTermExam, round2 } from '../services/resultCalculator';
import { ErpLanguage, ExamRecord } from '../types';

interface ExamAnalyticsChartsProps {
  lang: ErpLanguage;
  exam: ExamRecord;
  results: ComputedStudentResult[];
}

const GRADE_ORDER = ['A+', 'A', 'A-', 'B', 'C', 'D', 'F'] as const;

const GRADE_META: Record<
  (typeof GRADE_ORDER)[number],
  { gpaText: string; barBg: string; ringColor: string; labelBn: string; labelEn: string }
> = {
  'A+': {
    gpaText: '5.0',
    barBg: 'bg-emerald-600 dark:bg-emerald-500',
    ringColor: '#059669',
    labelBn: 'অসাধারণ',
    labelEn: 'Outstanding',
  },
  A: {
    gpaText: '4.0',
    barBg: 'bg-[#145343] dark:bg-teal-500',
    ringColor: '#145343',
    labelBn: 'উত্তম',
    labelEn: 'Excellent',
  },
  'A-': {
    gpaText: '3.5',
    barBg: 'bg-sky-600 dark:bg-sky-500',
    ringColor: '#0284c7',
    labelBn: 'খুব ভালো',
    labelEn: 'Very Good',
  },
  B: {
    gpaText: '3.0',
    barBg: 'bg-indigo-600 dark:bg-indigo-500',
    ringColor: '#4f46e5',
    labelBn: 'ভালো',
    labelEn: 'Good',
  },
  C: {
    gpaText: '2.0',
    barBg: 'bg-amber-500 dark:bg-amber-400',
    ringColor: '#d97706',
    labelBn: 'সন্তোষজনক',
    labelEn: 'Satisfactory',
  },
  D: {
    gpaText: '1.0',
    barBg: 'bg-orange-500 dark:bg-orange-400',
    ringColor: '#ea580c',
    labelBn: 'সাধারণ পাস',
    labelEn: 'Pass',
  },
  F: {
    gpaText: '0.0',
    barBg: 'bg-rose-600 dark:bg-rose-500',
    ringColor: '#e11d48',
    labelBn: 'অকৃতকার্য',
    labelEn: 'Fail',
  },
};

export const ExamAnalyticsCharts: React.FC<ExamAnalyticsChartsProps> = ({
  lang,
  exam,
  results,
}) => {
  const [selectedGrade, setSelectedGrade] = useState<string | null>(null);
  const weighted = isWeightedTermExam(exam);

  const analytics = useMemo(() => {
    const total = results.length;
    const passedList = results.filter(r => r.passed);
    const passed = passedList.length;
    const failed = total - passed;
    const withAbsent = results.filter(r => r.absentSubjectsCount > 0).length;

    const passRate = total > 0 ? round2((passed / total) * 100) : 0;
    const failRate = total > 0 ? round2((failed / total) * 100) : 0;

    const avgTotal =
      total > 0
        ? round2(results.reduce((s, r) => s + r.totalObtained, 0) / total)
        : 0;
    const avgPercent =
      total > 0
        ? round2(results.reduce((s, r) => s + r.percentage, 0) / total)
        : 0;
    const avgGpa =
      passed > 0
        ? round2(passedList.reduce((s, r) => s + r.gpa, 0) / passed)
        : 0;

    let topper: ComputedStudentResult | null = null;
    results.forEach(r => {
      if (!topper || r.totalObtained > topper.totalObtained) {
        topper = r;
      }
    });

    const dist: Record<string, ComputedStudentResult[]> = {
      'A+': [],
      A: [],
      'A-': [],
      B: [],
      C: [],
      D: [],
      F: [],
    };
    results.forEach(r => {
      const bucket = r.passed ? (GRADE_ORDER.includes(r.letterGrade as any) ? r.letterGrade : 'F') : 'F';
      dist[bucket].push(r);
    });

    const maxGradeCount = Math.max(1, ...GRADE_ORDER.map(g => dist[g].length));

    // Subject-level analytics
    const subjectStats = exam.subjects.map(sub => {
      const cat = weighted ? inferSubjectCategory(sub) : 'main';
      let entered = 0;
      let subPass = 0;
      let subFail = 0;
      let subAbsent = 0;
      let subAPlus = 0;
      let sumMarks = 0;
      let highest = 0;

      results.forEach(r => {
        const sr = r.subjects.find(x => x.subjectId === sub.id);
        if (!sr) return;
        if (sr.isAbsent) {
          subAbsent++;
          entered++;
          return;
        }
        if (cat === 'evaluation' && !sr.hasExplicitMark && sr.obtained === 0) {
          return;
        }
        entered++;
        sumMarks += sr.obtained;
        if (sr.obtained > highest) highest = sr.obtained;
        if (sr.passed) {
          subPass++;
          if (sr.letter === 'A+') subAPlus++;
        } else {
          subFail++;
        }
      });

      const subPassRate = entered > 0 ? round2((subPass / entered) * 100) : 0;
      const subAvg = entered - subAbsent > 0 ? round2(sumMarks / (entered - subAbsent)) : 0;

      return {
        subject: sub,
        category: cat,
        entered,
        passed: subPass,
        failed: subFail,
        absent: subAbsent,
        aPlus: subAPlus,
        passRate: subPassRate,
        avgMark: subAvg,
        highest: round2(highest),
      };
    });

    return {
      total,
      passed,
      failed,
      withAbsent,
      passRate,
      failRate,
      avgTotal,
      avgPercent,
      avgGpa,
      topper: topper as ComputedStudentResult | null,
      dist,
      maxGradeCount,
      subjectStats,
    };
  }, [results, exam, weighted]);

  const selectedGradeStudents = selectedGrade ? analytics.dist[selectedGrade] || [] : [];

  // SVG Donut ring metrics
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const passArc = (analytics.passRate / 100) * circumference;
  const failArc = Math.max(0, circumference - passArc);

  return (
    <div className="space-y-4">
      {/* KPI Metric Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3.5">
          <div className="text-[11px] text-stone-500 dark:text-slate-400 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-stone-400" />
            <span>{tr(lang, 'মোট পরীক্ষার্থী', 'Examinees')}</span>
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-stone-900 dark:text-white mt-1">
            {formatNum(analytics.total, lang)}
          </div>
          <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {tr(lang, 'অনুপস্থিত:', 'Absent:')} {formatNum(analytics.withAbsent, lang)}
          </div>
        </div>

        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3.5">
          <div className="text-[11px] text-stone-500 dark:text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>{tr(lang, 'উত্তীর্ণ হার', 'Pass Rate')}</span>
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
            {analytics.passRate.toFixed(1)}%
          </div>
          <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {formatNum(analytics.passed, lang)} / {formatNum(analytics.total, lang)} {tr(lang, 'জন', 'passed')}
          </div>
        </div>

        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3.5">
          <div className="text-[11px] text-stone-500 dark:text-slate-400">{tr(lang, 'অকৃতকার্য (Fail)', 'Failed Core')}</div>
          <div className="text-xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-1">
            {formatNum(analytics.failed, lang)}
          </div>
          <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {analytics.failRate.toFixed(1)}% {tr(lang, 'অকৃতকার্য', 'of examinees')}
          </div>
        </div>

        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3.5">
          <div className="text-[11px] text-stone-500 dark:text-slate-400 flex items-center gap-1.5">
            <Award className="w-3.5 h-3.5 text-emerald-600" />
            <span>{tr(lang, 'মোট A+ প্রাপ্ত', 'Total A+')}</span>
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#145343] dark:text-emerald-300 mt-1">
            {formatNum(analytics.dist['A+'].length, lang)}
          </div>
          <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {analytics.total > 0 ? round2((analytics.dist['A+'].length / analytics.total) * 100).toFixed(1) : '0.0'}% {tr(lang, 'হার', 'share')}
          </div>
        </div>

        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3.5">
          <div className="text-[11px] text-stone-500 dark:text-slate-400 flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-sky-600" />
            <span>{tr(lang, 'গড় নম্বর / GPA', 'Avg Score · GPA')}</span>
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-stone-900 dark:text-white mt-1">
            {analytics.avgTotal.toFixed(1)}
          </div>
          <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {analytics.avgPercent.toFixed(1)}% · GPA {analytics.avgGpa.toFixed(2)}
          </div>
        </div>

        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3.5">
          <div className="text-[11px] text-stone-500 dark:text-slate-400">{tr(lang, 'সর্বোচ্চ নম্বর', 'Highest Score')}</div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#145343] dark:text-emerald-400 mt-1">
            {analytics.topper ? analytics.topper.totalObtained.toFixed(2) : '0'}
          </div>
          <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 truncate" title={analytics.topper?.student.nameEn}>
            {analytics.topper ? analytics.topper.student.nameEn : '—'}
          </div>
        </div>
      </div>

      {/* Main Grade Distribution Chart + Pass/Fail Donut */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Grade Distribution Vertical Column Chart */}
        <div className="lg:col-span-2 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-stone-900 dark:text-white flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                <span>{tr(lang, 'গ্রেড বিতরণ সামারি চার্ট (Grade Distribution Summary)', 'Visual Grade Distribution Summary Chart')}</span>
              </h3>
              <p className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                {tr(
                  lang,
                  'যেকোনো গ্রেডের বারে ক্লিক করলে ওই গ্রেডপ্রাপ্ত শিক্ষার্থীদের তালিকা নিচে দেখতে পাবেন',
                  'Click any grade bar to inspect the students who achieved that grade'
                )}
              </p>
            </div>
            {selectedGrade && (
              <button
                type="button"
                onClick={() => setSelectedGrade(null)}
                className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 text-[11px] font-semibold flex items-center gap-1 hover:bg-stone-50 dark:hover:bg-slate-800"
              >
                <X className="w-3 h-3" />
                <span>{tr(lang, 'ফিল্টার সরান', 'Clear Filter')}</span>
              </button>
            )}
          </div>

          {/* Chart Canvas with Reference Gridlines */}
          <div className="relative pt-4 pb-1">
            {/* Background reference lines */}
            <div className="absolute inset-x-0 top-4 bottom-12 flex flex-col justify-between pointer-events-none">
              {[100, 75, 50, 25, 0].map(pct => (
                <div key={pct} className="w-full border-t border-dashed border-stone-200/80 dark:border-slate-800" />
              ))}
            </div>

            <div className="relative z-10 grid grid-cols-7 gap-2 sm:gap-3 items-end">
              {GRADE_ORDER.map(grade => {
                const count = analytics.dist[grade].length;
                const sharePct = analytics.total > 0 ? round2((count / analytics.total) * 100) : 0;
                const heightPct = analytics.total > 0 ? Math.round((count / analytics.maxGradeCount) * 100) : 0;
                const meta = GRADE_META[grade];
                const isActive = selectedGrade === grade;

                return (
                  <button
                    key={grade}
                    type="button"
                    onClick={() => setSelectedGrade(prev => (prev === grade ? null : grade))}
                    className={`group flex flex-col items-center gap-1.5 rounded-xl p-1.5 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-stone-100 dark:bg-slate-800/90 ring-2 ring-[#145343] dark:ring-emerald-400'
                        : 'hover:bg-stone-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="text-center leading-tight tabular-nums">
                      <div className="font-mono font-bold text-stone-900 dark:text-white text-xs">
                        {formatNum(count, lang)}
                      </div>
                      <div className="text-[10px] text-stone-500 dark:text-slate-400">
                        {sharePct.toFixed(0)}%
                      </div>
                    </div>

                    <div className="w-full max-w-[44px] h-36 bg-stone-100/90 dark:bg-slate-900 rounded-t-lg flex items-end overflow-hidden border border-stone-200/70 dark:border-slate-800">
                      <div
                        className={`w-full rounded-t-md transition-all duration-300 ${meta.barBg} ${
                          selectedGrade && !isActive ? 'opacity-50' : 'opacity-95 group-hover:opacity-100'
                        }`}
                        style={{ height: `${count > 0 ? Math.max(8, heightPct) : 0}%` }}
                      />
                    </div>

                    <div className="text-center leading-tight">
                      <div className="font-bold text-xs text-stone-900 dark:text-white">{grade}</div>
                      <div className="text-[10px] font-mono text-stone-500 dark:text-slate-400 tabular-nums">
                        {meta.gpaText}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Grade Drill-down */}
          {selectedGrade && (
            <div className="rounded-lg border border-stone-200 dark:border-slate-800 bg-stone-50/80 dark:bg-slate-900/70 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-stone-800 dark:text-slate-200">
                <span>
                  {tr(
                    lang,
                    `গ্রেড "${selectedGrade}" (${GRADE_META[selectedGrade as keyof typeof GRADE_META]?.labelBn || ''}) — ${formatNum(selectedGradeStudents.length, lang)} জন শিক্ষার্থী`,
                    `Grade "${selectedGrade}" (${GRADE_META[selectedGrade as keyof typeof GRADE_META]?.labelEn || ''}) — ${selectedGradeStudents.length} student(s)`
                  )}
                </span>
              </div>
              {selectedGradeStudents.length === 0 ? (
                <div className="text-[11px] text-stone-500 dark:text-slate-400">
                  {tr(lang, 'এই গ্রেডে কোনো শিক্ষার্থী নেই।', 'No students in this grade bracket.')}
                </div>
              ) : (
                <div className="max-h-40 overflow-y-auto divide-y divide-stone-200/70 dark:divide-slate-800 text-[11px]">
                  {selectedGradeStudents.map(r => (
                    <div key={r.student.id} className="py-1.5 flex items-center justify-between gap-2">
                      <div className="min-w-0 truncate">
                        <span className="font-mono font-bold text-stone-700 dark:text-slate-300 mr-2">
                          #{r.student.rollNumber || '-'}
                        </span>
                        <span className="font-mono text-stone-500 mr-2">{r.student.studentId}</span>
                        <span className="font-semibold text-stone-900 dark:text-white">{r.student.nameEn}</span>
                        {r.student.sectionName && (
                          <span className="text-stone-500 ml-1.5">({r.student.sectionName})</span>
                        )}
                      </div>
                      <div className="font-mono tabular-nums shrink-0 font-bold text-stone-800 dark:text-slate-200">
                        {r.totalObtained.toFixed(2)} · GPA {r.passed ? r.gpa.toFixed(2) : 'Fail'}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Pass vs Fail Donut Chart Card */}
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 flex flex-col justify-between space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm text-stone-900 dark:text-white flex items-center gap-2">
              <PieChart className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
              <span>{tr(lang, 'পাস বনাম ফেল অনুপাত', 'Pass vs Fail Breakdown')}</span>
            </h3>
          </div>

          <div className="flex items-center justify-center py-2">
            <div className="relative w-32 h-32">
              <svg viewBox="0 0 112 112" className="w-full h-full -rotate-90">
                <circle
                  cx="56"
                  cy="56"
                  r={radius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="12"
                  className="text-stone-100 dark:text-slate-800"
                />
                {analytics.total > 0 && analytics.failed > 0 && (
                  <circle
                    cx="56"
                    cy="56"
                    r={radius}
                    fill="none"
                    stroke="#e11d48"
                    strokeWidth="12"
                    strokeDasharray={`${failArc} ${circumference}`}
                    strokeDashoffset={-passArc}
                  />
                )}
                {analytics.total > 0 && analytics.passed > 0 && (
                  <circle
                    cx="56"
                    cy="56"
                    r={radius}
                    fill="none"
                    stroke="#145343"
                    strokeWidth="12"
                    strokeDasharray={`${passArc} ${circumference}`}
                  />
                )}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-lg font-bold font-mono tabular-nums text-stone-900 dark:text-white">
                  {analytics.passRate.toFixed(0)}%
                </span>
                <span className="text-[10px] text-stone-500 dark:text-slate-400 font-semibold">
                  {tr(lang, 'পাস হার', 'Pass Rate')}
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-2 border-t border-stone-100 dark:border-slate-800 pt-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#145343] dark:bg-emerald-500" />
                <span className="font-semibold text-stone-700 dark:text-slate-300">
                  {tr(lang, 'উত্তীর্ণ (Passed)', 'Passed')}
                </span>
              </div>
              <span className="font-mono font-bold tabular-nums text-stone-900 dark:text-white">
                {formatNum(analytics.passed, lang)} ({analytics.passRate.toFixed(1)}%)
              </span>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-xs bg-rose-600" />
                <span className="font-semibold text-stone-700 dark:text-slate-300">
                  {tr(lang, 'অকৃতকার্য (Failed)', 'Failed')}
                </span>
              </div>
              <span className="font-mono font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {formatNum(analytics.failed, lang)} ({analytics.failRate.toFixed(1)}%)
              </span>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
                <span className="font-semibold text-stone-700 dark:text-slate-300">
                  {tr(lang, 'A+ ও A অর্জনকারী', 'A+ & A Achievers')}
                </span>
              </div>
              <span className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatNum(analytics.dist['A+'].length + analytics.dist['A'].length, lang)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Subject-Wise Performance Chart */}
      {analytics.subjectStats.length > 0 && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-stone-900 dark:text-white">
                {tr(lang, 'বিষয়ভিত্তিক ফলাফল ও পাসের হার বিশ্লেষণ', 'Subject-Wise Pass Rate & Average Performance')}
              </h3>
              <p className="text-[11px] text-stone-500 dark:text-slate-400">
                {tr(
                  lang,
                  'প্রতিটি বিষয়ের গড় নম্বর, সর্বোচ্চ নম্বর, A+ সংখ্যা এবং উত্তীর্ণের হার',
                  'Average mark, highest score, A+ count, and pass percentage per subject'
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {analytics.subjectStats.map(st => (
              <div
                key={st.subject.id}
                className="rounded-lg border border-stone-200/80 dark:border-slate-800 bg-stone-50/50 dark:bg-slate-900/50 p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-stone-900 dark:text-white truncate">
                    {st.subject.subjectName}
                    {weighted && (
                      <span className="ml-1.5 text-[10px] font-normal text-stone-500 dark:text-slate-400">
                        ({st.category === 'evaluation' ? tr(lang, 'মূল্যায়ন', 'Eval') : tr(lang, 'মূল', 'Core')})
                      </span>
                    )}
                  </div>
                  <div className="font-mono tabular-nums font-bold text-[#145343] dark:text-emerald-400 shrink-0">
                    {st.passRate.toFixed(0)}% {tr(lang, 'পাস', 'Pass')}
                  </div>
                </div>

                <div className="w-full h-2.5 rounded-full bg-stone-200 dark:bg-slate-800 overflow-hidden flex">
                  <div
                    className="h-full bg-[#145343] dark:bg-emerald-500 transition-all duration-300"
                    style={{ width: `${Math.min(100, st.passRate)}%` }}
                  />
                  {st.failed > 0 && (
                    <div
                      className="h-full bg-rose-500"
                      style={{
                        width: `${st.entered > 0 ? Math.min(100 - st.passRate, (st.failed / st.entered) * 100) : 0}%`,
                      }}
                    />
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-600 dark:text-slate-300 tabular-nums">
                  <span>
                    {tr(lang, 'গড়:', 'Avg:')} <strong>{st.avgMark.toFixed(1)}</strong> · {tr(lang, 'সর্বোচ্চ:', 'High:')} <strong>{st.highest.toFixed(1)}</strong>
                  </span>
                  <span>
                    A+: <strong className="text-emerald-700 dark:text-emerald-400">{st.aPlus}</strong> · {tr(lang, 'পাস:', 'Pass:')} <strong>{st.passed}</strong> · {tr(lang, 'ফেল:', 'Fail:')} <strong className="text-rose-600">{st.failed}</strong>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
