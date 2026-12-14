import {
  ExamRecord,
  ExamSubjectConfig,
  GradeBand,
  GradingRuleConfig,
  StudentMarkEntry,
  StudentRecord,
  SubjectMarkDetail,
} from '../types';

export interface ComputedSubjectResult {
  subjectId: string;
  subjectName: string;
  subjectCategory: 'main' | 'evaluation';
  fullMarks: number;
  passMarks: number;
  theory?: number;
  practical?: number;
  mcq?: number;
  termFinalRaw?: number;
  termFinal65?: number;
  monthlyTestRaw?: number;
  monthlyTest20?: number;
  classTestRaw?: number;
  classTest10?: number;
  attendanceMark?: number;
  hasExplicitMark: boolean;
  evalStatus: 'Pass' | 'Fail' | '';
  obtained: number;
  percentage: number;
  letter: string;
  gpa: number;
  passed: boolean;
  isAbsent: boolean;
  isOptional: boolean;
}

export interface ComputedStudentResult {
  student: StudentRecord;
  isWeightedFormat: boolean;
  subjects: ComputedSubjectResult[];
  mainSubjects: ComputedSubjectResult[];
  evaluationSubjects: ComputedSubjectResult[];
  workingDays?: number;
  presentDays?: number;
  comments?: string;
  totalFullMarks: number;
  totalObtained: number;
  percentage: number;
  gpa: number;
  gpaWithoutOptional: number;
  letterGrade: string;
  passed: boolean;
  failedSubjectsCount: number;
  absentSubjectsCount: number;
  meritPosition: number | null;
  sectionMeritPosition: number | null;
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * The multi-component weighted result format (65% Term Final + 20 MT + 10 CT + 5 Attendance)
 * applies strictly to Half-Yearly and Annual examinations.
 */
export function isWeightedTermExam(exam?: Pick<ExamRecord, 'examType'> | null): boolean {
  return exam?.examType === 'Half-Yearly' || exam?.examType === 'Annual';
}

export function inferSubjectCategory(subject: Pick<ExamSubjectConfig, 'subjectName' | 'subjectCategory'>): 'main' | 'evaluation' {
  if (subject.subjectCategory === 'main' || subject.subjectCategory === 'evaluation') {
    return subject.subjectCategory;
  }
  const normalized = subject.subjectName.trim().toLowerCase();
  if (/^(es\s*(&|and)?\s*gk|gk|general\s*knowledge|religion|islam|hindu|arts?\s*(&|and)?\s*crafts?|drawing)$/i.test(normalized)) {
    return 'evaluation';
  }
  return 'main';
}

export function computeWeightedSubjectDetail(detail: SubjectMarkDetail | undefined): {
  termFinalRaw: number;
  termFinal65: number;
  monthlyTestRaw: number;
  monthlyTest20: number;
  classTestRaw: number;
  classTest10: number;
  attendanceMark: number;
  total: number;
  hasAnyComponent: boolean;
} {
  const hasAnyComponent =
    detail !== undefined &&
    (detail.termFinalRaw !== undefined ||
      detail.monthlyTestRaw !== undefined ||
      detail.classTestRaw !== undefined ||
      detail.attendanceMark !== undefined);

  if (!hasAnyComponent && detail && detail.total !== undefined && !detail.isAbsent) {
    const legacyTotal = round2(detail.total);
    return {
      termFinalRaw: 0,
      termFinal65: 0,
      monthlyTestRaw: 0,
      monthlyTest20: 0,
      classTestRaw: 0,
      classTest10: 0,
      attendanceMark: 0,
      total: legacyTotal,
      hasAnyComponent: false,
    };
  }

  const termFinalRaw = Math.max(0, Number(detail?.termFinalRaw ?? 0) || 0);
  const termFinal65 = round2(termFinalRaw * 0.65);
  const monthlyTestRaw = Math.max(0, Number(detail?.monthlyTestRaw ?? 0) || 0);
  const monthlyTest20 = round2((monthlyTestRaw / 30) * 20);
  const classTestRaw = Math.max(0, Number(detail?.classTestRaw ?? 0) || 0);
  const classTest10 = round2((classTestRaw / 20) * 10);
  const attendanceMark = Math.max(0, Math.min(5, Number(detail?.attendanceMark ?? 0) || 0));
  const total = round2(termFinal65 + monthlyTest20 + ctTo10(classTestRaw, classTest10) + attendanceMark);

  return {
    termFinalRaw,
    termFinal65,
    monthlyTestRaw,
    monthlyTest20,
    classTestRaw,
    classTest10,
    attendanceMark,
    total,
    hasAnyComponent,
  };
}

function ctTo10(raw: number, computed: number): number {
  return Number.isFinite(computed) ? computed : round2((raw / 20) * 10);
}

export function applyRounding(value: number, mode: GradingRuleConfig['roundingMode']): number {
  if (mode === 'round') return Math.round(value);
  if (mode === 'ceil') return Math.ceil(value);
  if (mode === 'floor') return Math.floor(value);
  return round2(value);
}

export function lookupGradeBand(percentage: number, scale: GradeBand[]): GradeBand {
  const sorted = [...scale].sort((a, b) => b.minPercent - a.minPercent);
  for (const band of sorted) {
    if (percentage >= band.minPercent && percentage <= band.maxPercent + 0.001) {
      return band;
    }
  }
  return sorted[sorted.length - 1] || { minPercent: 0, maxPercent: 32.99, letter: 'F', gpa: 0.0 };
}

export function lookupGpaLetter(gpa: number, scale: GradeBand[]): string {
  if (gpa <= 0) return 'F';
  const sorted = [...scale].sort((a, b) => b.gpa - a.gpa);
  for (const band of sorted) {
    if (gpa >= band.gpa - 0.001) {
      return band.letter;
    }
  }
  return 'F';
}

export function computeSubjectResult(
  subject: ExamSubjectConfig,
  markEntry: StudentMarkEntry | undefined,
  rule: GradingRuleConfig,
  weightedMode = false
): ComputedSubjectResult {
  const detail = markEntry?.subjectMarks[subject.id];
  const category = weightedMode ? inferSubjectCategory(subject) : 'main';
  const isAbsent = Boolean(detail?.isAbsent) || detail === undefined;

  if (isAbsent) {
    return {
      subjectId: subject.id,
      subjectName: subject.subjectName,
      subjectCategory: category,
      fullMarks: subject.fullMarks,
      passMarks: subject.passMarks,
      termFinalRaw: 0,
      termFinal65: 0,
      monthlyTestRaw: 0,
      monthlyTest20: 0,
      classTestRaw: 0,
      classTest10: 0,
      attendanceMark: 0,
      hasExplicitMark: false,
      evalStatus: '',
      obtained: 0,
      percentage: 0,
      letter: 'F',
      gpa: 0.0,
      passed: false,
      isAbsent: true,
      isOptional: Boolean(subject.isOptional),
    };
  }

  if (weightedMode) {
    if (category === 'evaluation') {
      const hasExplicit = detail.total !== undefined && !Number.isNaN(Number(detail.total));
      const obtained = round2(Math.max(0, Number(detail.total ?? 0) || 0));
      const full = subject.fullMarks > 0 ? subject.fullMarks : 100;
      const percentage = full > 0 ? round2((obtained / full) * 100) : 0;
      const passThreshold = subject.passMarks > 0 ? subject.passMarks : 33;
      const passed = obtained >= passThreshold;
      const band = passed
        ? lookupGradeBand(percentage, rule.scale)
        : { minPercent: 0, maxPercent: 32.99, letter: 'F', gpa: 0.0 };

      return {
        subjectId: subject.id,
        subjectName: subject.subjectName,
        subjectCategory: 'evaluation',
        fullMarks: full,
        passMarks: passThreshold,
        hasExplicitMark: hasExplicit,
        evalStatus: hasExplicit ? (passed ? 'Pass' : 'Fail') : '',
        obtained,
        percentage,
        letter: band.letter,
        gpa: band.gpa,
        passed,
        isAbsent: false,
        isOptional: false,
      };
    }

    const weighted = computeWeightedSubjectDetail(detail);
    const full = subject.fullMarks > 0 ? subject.fullMarks : 100;
    const passThreshold = subject.passMarks > 0 ? subject.passMarks : 33;
    const obtained = weighted.total;
    const percentage = full > 0 ? round2((obtained / full) * 100) : 0;
    const passed = obtained >= passThreshold;
    const band = passed
      ? lookupGradeBand(percentage, rule.scale)
      : { minPercent: 0, maxPercent: 32.99, letter: 'F', gpa: 0.0 };

    return {
      subjectId: subject.id,
      subjectName: subject.subjectName,
      subjectCategory: 'main',
      fullMarks: full,
      passMarks: passThreshold,
      termFinalRaw: weighted.termFinalRaw,
      termFinal65: weighted.termFinal65,
      monthlyTestRaw: weighted.monthlyTestRaw,
      monthlyTest20: weighted.monthlyTest20,
      classTestRaw: weighted.classTestRaw,
      classTest10: weighted.classTest10,
      attendanceMark: weighted.attendanceMark,
      hasExplicitMark: true,
      evalStatus: passed ? 'Pass' : 'Fail',
      obtained,
      percentage,
      letter: band.letter,
      gpa: band.gpa,
      passed,
      isAbsent: false,
      isOptional: Boolean(subject.isOptional),
    };
  }

  const rawTotal =
    detail.total !== undefined
      ? detail.total
      : (detail.theory || 0) + (detail.practical || 0) + (detail.mcq || 0);
  const obtained = applyRounding(rawTotal, rule.roundingMode);
  const percentage = subject.fullMarks > 0 ? (obtained / subject.fullMarks) * 100 : 0;

  let passed = obtained >= subject.passMarks;
  if (subject.theoryPass !== undefined && detail.theory !== undefined && detail.theory < subject.theoryPass) {
    passed = false;
  }
  if (subject.practicalPass !== undefined && detail.practical !== undefined && detail.practical < subject.practicalPass) {
    passed = false;
  }
  if (subject.mcqPass !== undefined && detail.mcq !== undefined && detail.mcq < subject.mcqPass) {
    passed = false;
  }

  const band = passed
    ? lookupGradeBand(percentage, rule.scale)
    : { minPercent: 0, maxPercent: 32.99, letter: 'F', gpa: 0.0 };

  return {
    subjectId: subject.id,
    subjectName: subject.subjectName,
    subjectCategory: 'main',
    fullMarks: subject.fullMarks,
    passMarks: subject.passMarks,
    theory: detail.theory,
    practical: detail.practical,
    mcq: detail.mcq,
    hasExplicitMark: true,
    evalStatus: passed ? 'Pass' : 'Fail',
    obtained,
    percentage: round2(percentage),
    letter: band.letter,
    gpa: band.gpa,
    passed,
    isAbsent: false,
    isOptional: Boolean(subject.isOptional),
  };
}

export function computeExamResults(
  exam: ExamRecord,
  students: StudentRecord[],
  marks: StudentMarkEntry[],
  rule: GradingRuleConfig
): ComputedStudentResult[] {
  const weightedMode = isWeightedTermExam(exam);
  const markMap = new Map(marks.filter(m => m.examId === exam.id).map(m => [m.studentId, m]));

  const filteredStudents = students.filter(
    s =>
      s.status === 'Active' &&
      s.className === exam.className &&
      (exam.sectionName === 'All' || !exam.sectionName || s.sectionName === exam.sectionName)
  );

  const initial: ComputedStudentResult[] = filteredStudents.map(student => {
    const entry = markMap.get(student.id);
    const subjectResults = exam.subjects.map(sub => computeSubjectResult(sub, entry, rule, weightedMode));

    const mainSubjects = weightedMode
      ? subjectResults.filter(s => s.subjectCategory === 'main')
      : subjectResults;
    const evaluationSubjects = weightedMode
      ? subjectResults.filter(s => s.subjectCategory === 'evaluation')
      : [];

    const coreSubjects = mainSubjects.length > 0 ? mainSubjects : subjectResults;
    const compulsory = coreSubjects.filter(s => !s.isOptional);
    const optional = coreSubjects.filter(s => s.isOptional);

    const activeForTotal =
      rule.absentPolicy === 'exclude' && !weightedMode
        ? coreSubjects.filter(s => !s.isAbsent)
        : coreSubjects;

    const totalFullMarks = round2(activeForTotal.reduce((sum, s) => sum + s.fullMarks, 0));
    const totalObtained = round2(activeForTotal.reduce((sum, s) => sum + s.obtained, 0));
    const percentage = totalFullMarks > 0 ? round2((totalObtained / totalFullMarks) * 100) : 0;

    const failedCompulsory = compulsory.filter(s => !s.passed);
    const absentSubjectsCount = coreSubjects.filter(s => s.isAbsent).length;

    let passed =
      rule.passRule === 'all_subjects' || weightedMode
        ? failedCompulsory.length === 0
        : percentage >= 33;

    if ((rule.absentPolicy === 'zero_fail' || weightedMode) && compulsory.some(s => s.isAbsent)) {
      passed = false;
    }

    const compulsoryCount = compulsory.length || 1;
    const compulsoryGpaSum = compulsory.reduce((sum, s) => sum + s.gpa, 0);
    const gpaWithoutOptional = passed
      ? round2(compulsoryGpaSum / compulsoryCount)
      : 0.0;

    const optionalBonus = optional.reduce(
      (sum, s) => sum + Math.max(0, s.gpa - rule.optionalSubjectBonusThreshold),
      0
    );

    const maxGpa = Math.max(...rule.scale.map(b => b.gpa), 5.0);
    const rawGpa = passed ? Math.min(maxGpa, (compulsoryGpaSum + optionalBonus) / compulsoryCount) : 0.0;
    const gpa = round2(rawGpa);
    const letterGrade = passed ? lookupGpaLetter(gpa, rule.scale) : 'F';

    return {
      student,
      isWeightedFormat: weightedMode,
      subjects: subjectResults,
      mainSubjects,
      evaluationSubjects,
      workingDays: entry?.workingDays,
      presentDays: entry?.presentDays,
      comments: entry?.comments ?? entry?.remarks,
      totalFullMarks,
      totalObtained,
      percentage,
      gpa,
      gpaWithoutOptional,
      letterGrade,
      passed,
      failedSubjectsCount: failedCompulsory.length,
      absentSubjectsCount,
      meritPosition: null,
      sectionMeritPosition: null,
    };
  });

  // Compute class-wide merit ranking (Passed students sorted by GPA desc, then totalObtained desc, then roll asc)
  const passedSorted = [...initial]
    .filter(r => r.passed)
    .sort((a, b) => {
      if (b.gpa !== a.gpa) return b.gpa - a.gpa;
      if (b.totalObtained !== a.totalObtained) return b.totalObtained - a.totalObtained;
      return Number(a.student.rollNumber || 9999) - Number(b.student.rollNumber || 9999);
    });

  passedSorted.forEach((item, idx) => {
    item.meritPosition = idx + 1;
  });

  // Section-wise merit position
  const bySection = new Map<string, ComputedStudentResult[]>();
  passedSorted.forEach(item => {
    const sec = item.student.sectionName || 'Default';
    const arr = bySection.get(sec) || [];
    arr.push(item);
    bySection.set(sec, arr);
  });
  bySection.forEach(arr => {
    arr.forEach((item, idx) => {
      item.sectionMeritPosition = idx + 1;
    });
  });

  return initial.sort(
    (a, b) => Number(a.student.rollNumber || 9999) - Number(b.student.rollNumber || 9999)
  );
}

