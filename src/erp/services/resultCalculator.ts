import {
  ExamRecord,
  ExamSubjectConfig,
  GradeBand,
  GradingRuleConfig,
  StudentMarkEntry,
  StudentRecord,
} from '../types';

export interface ComputedSubjectResult {
  subjectId: string;
  subjectName: string;
  fullMarks: number;
  passMarks: number;
  theory?: number;
  practical?: number;
  mcq?: number;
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
  subjects: ComputedSubjectResult[];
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

export function applyRounding(value: number, mode: GradingRuleConfig['roundingMode']): number {
  if (mode === 'round') return Math.round(value);
  if (mode === 'ceil') return Math.ceil(value);
  if (mode === 'floor') return Math.floor(value);
  return Math.round(value * 100) / 100;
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
  rule: GradingRuleConfig
): ComputedSubjectResult {
  const detail = markEntry?.subjectMarks[subject.id];
  const isAbsent = Boolean(detail?.isAbsent) || detail === undefined;

  if (isAbsent) {
    return {
      subjectId: subject.id,
      subjectName: subject.subjectName,
      fullMarks: subject.fullMarks,
      passMarks: subject.passMarks,
      obtained: 0,
      percentage: 0,
      letter: 'F',
      gpa: 0.0,
      passed: false,
      isAbsent: true,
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
    fullMarks: subject.fullMarks,
    passMarks: subject.passMarks,
    theory: detail.theory,
    practical: detail.practical,
    mcq: detail.mcq,
    obtained,
    percentage: Math.round(percentage * 100) / 100,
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
  const markMap = new Map(marks.filter(m => m.examId === exam.id).map(m => [m.studentId, m]));

  const filteredStudents = students.filter(
    s =>
      s.status === 'Active' &&
      s.className === exam.className &&
      (exam.sectionName === 'All' || !exam.sectionName || s.sectionName === exam.sectionName)
  );

  const initial: ComputedStudentResult[] = filteredStudents.map(student => {
    const entry = markMap.get(student.id);
    const subjectResults = exam.subjects.map(sub => computeSubjectResult(sub, entry, rule));

    const compulsory = subjectResults.filter(s => !s.isOptional);
    const optional = subjectResults.filter(s => s.isOptional);

    const activeForTotal =
      rule.absentPolicy === 'exclude'
        ? subjectResults.filter(s => !s.isAbsent)
        : subjectResults;

    const totalFullMarks = activeForTotal.reduce((sum, s) => sum + s.fullMarks, 0);
    const totalObtained = activeForTotal.reduce((sum, s) => sum + s.obtained, 0);
    const percentage = totalFullMarks > 0 ? Math.round((totalObtained / totalFullMarks) * 10000) / 100 : 0;

    const failedCompulsory = compulsory.filter(s => !s.passed);
    const absentSubjectsCount = subjectResults.filter(s => s.isAbsent).length;

    let passed =
      rule.passRule === 'all_subjects'
        ? failedCompulsory.length === 0
        : percentage >= 33;

    if (rule.absentPolicy === 'zero_fail' && compulsory.some(s => s.isAbsent)) {
      passed = false;
    }

    const compulsoryCount = compulsory.length || 1;
    const compulsoryGpaSum = compulsory.reduce((sum, s) => sum + s.gpa, 0);
    const gpaWithoutOptional = passed
      ? Math.round((compulsoryGpaSum / compulsoryCount) * 100) / 100
      : 0.0;

    const optionalBonus = optional.reduce(
      (sum, s) => sum + Math.max(0, s.gpa - rule.optionalSubjectBonusThreshold),
      0
    );

    const maxGpa = Math.max(...rule.scale.map(b => b.gpa), 5.0);
    const rawGpa = passed ? Math.min(maxGpa, (compulsoryGpaSum + optionalBonus) / compulsoryCount) : 0.0;
    const gpa = Math.round(rawGpa * 100) / 100;
    const letterGrade = passed ? lookupGpaLetter(gpa, rule.scale) : 'F';

    return {
      student,
      subjects: subjectResults,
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
