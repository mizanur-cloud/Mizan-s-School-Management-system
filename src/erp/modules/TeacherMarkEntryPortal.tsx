import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Cloud,
  CloudOff,
  LogIn,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { recordErpAudit } from '../security';
import {
  computeSubjectResult,
  computeWeightedSubjectDetail,
  inferSubjectCategory,
  isWeightedTermExam,
  round2,
} from '../services/resultCalculator';
import {
  ApprovedMarkTeacherDoc,
  checkTeacherCloudMarkAccess,
  listApprovedMarkTeachers,
  pullExamsAndMarksFromCloud,
  removeApprovedMarkTeacher,
  syncExamToCloud,
  syncMarksBatchToCloud,
  upsertApprovedMarkTeacher,
} from '../services/markEntryCloudService';
import {
  buildSubjectsForClassName,
  getPlayToTenTargetClasses,
} from '../services/examExcelAutoImportService';
import {
  ErpLanguage,
  ErpUserRole,
  ExamRecord,
  ExamSubjectConfig,
  ExamType,
  GradingRuleConfig,
  StudentMarkEntry,
  StudentRecord,
  SubjectMarkDetail,
} from '../types';
import { AppState } from '../../services/storage';
import { Teacher } from '../../types';

interface TeacherMarkEntryPortalProps {
  lang: ErpLanguage;
  exams: ExamRecord[];
  students: StudentRecord[];
  marks: StudentMarkEntry[];
  gradingRules: GradingRuleConfig[];
  routineState: AppState;
  academicYear: string;
  currentUser: { username: string; role: ErpUserRole };
  cloudCanEdit: boolean;
  cloudEmail: string | null;
  cloudDisplayName: string;
  cloudUid: string | null;
  onChanged: () => void;
  onNotice: (msg: string) => void;
  onOpenCloudLogin: () => void;
  onOpenFullResults: () => void;
}

type StudentFilterMode = 'all' | 'pending' | 'entered' | 'modified' | 'failed' | 'absent';

const QUICK_EXAM_TYPES: { value: ExamType; labelBn: string; labelEn: string }[] = [
  { value: 'Half-Yearly', labelBn: 'অর্ধবার্ষিক (Half-Yearly)', labelEn: 'Half-Yearly' },
  { value: 'Annual', labelBn: 'বার্ষিক (Annual)', labelEn: 'Annual' },
  { value: 'Class Test', labelBn: 'শ্রেণি পরীক্ষা (Class Test)', labelEn: 'Class Test' },
  { value: 'First Term', labelBn: 'প্রথম সাময়িক (First Term)', labelEn: 'First Term' },
  { value: 'Second Term', labelBn: 'দ্বিতীয় সাময়িক (Second Term)', labelEn: 'Second Term' },
  { value: 'Model Test', labelBn: 'মডেল টেস্ট (Model Test)', labelEn: 'Model Test' },
];

function handlePortalGridKeyDown(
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
    `input[data-portal-nav="${colKey}::${nextRow}"]`
  );
  if (target && !target.disabled) {
    target.focus();
    target.select();
  }
}

function getTeacherAssignedClassAndSubjectMap(
  teacher: Teacher | undefined,
  routineState: AppState
): { classNames: Set<string>; subjectNamesByClass: Map<string, Set<string>> } {
  const classNames = new Set<string>();
  const subjectNamesByClass = new Map<string, Set<string>>();
  if (!teacher) return { classNames, subjectNamesByClass };

  const classById = new Map(routineState.classes.map(c => [c.id, c]));
  const subjectById = new Map(routineState.subjects.map(s => [s.id, s]));

  const addPair = (clsName: string, subName?: string) => {
    if (!clsName) return;
    classNames.add(clsName);
    if (subName) {
      const set = subjectNamesByClass.get(clsName) || new Set<string>();
      set.add(subName.trim().toLowerCase());
      subjectNamesByClass.set(clsName, set);
    }
  };

  // 1. Timetable entries
  routineState.entries.forEach(entry => {
    if (entry.teacherId !== teacher.id) return;
    const cls = classById.get(entry.classId);
    const sub = subjectById.get(entry.subjectId);
    if (cls) addPair(cls.name, sub?.name);
  });

  // 2. Class & section requirements
  routineState.classes.forEach(cls => {
    cls.subjectRequirements.forEach(req => {
      if (req.assignedTeacherId === teacher.id) {
        const sub = subjectById.get(req.subjectId);
        addPair(cls.name, sub?.name);
      }
    });
    cls.sections.forEach(sec => {
      if (sec.classTeacherId === teacher.id) {
        classNames.add(cls.name);
      }
      if (sec.subjectConfigs) {
        Object.entries(sec.subjectConfigs).forEach(([sid, cfg]) => {
          if (cfg.assignedTeacherId === teacher.id) {
            const sub = subjectById.get(sid);
            addPair(cls.name, sub?.name);
          }
        });
      }
    });
    if (cls.blockTeacherIds?.includes(teacher.id)) {
      classNames.add(cls.name);
      cls.subjectRequirements.forEach(req => {
        const sub = subjectById.get(req.subjectId);
        addPair(cls.name, sub?.name);
      });
    }
  });

  // 3. Teacher explicit assignments
  teacher.assignedClassSections?.forEach(a => {
    const cls = classById.get(a.classId);
    const sub = a.subjectId ? subjectById.get(a.subjectId) : undefined;
    if (cls) addPair(cls.name, sub?.name);
  });

  return { classNames, subjectNamesByClass };
}

function hasEnteredValue(
  detail: SubjectMarkDetail | undefined,
  weightedMode: boolean,
  category: 'main' | 'evaluation'
): boolean {
  if (!detail) return false;
  if (detail.isAbsent) return true;
  if (weightedMode && category === 'main') {
    return (
      detail.termFinalRaw !== undefined ||
      detail.monthlyTestRaw !== undefined ||
      detail.classTestRaw !== undefined ||
      detail.attendanceMark !== undefined ||
      (detail.total !== undefined && detail.total > 0)
    );
  }
  return detail.total !== undefined || detail.theory !== undefined || detail.mcq !== undefined || detail.practical !== undefined;
}

export const TeacherMarkEntryPortal: React.FC<TeacherMarkEntryPortalProps> = ({
  lang,
  exams,
  students,
  marks,
  gradingRules,
  routineState,
  academicYear,
  currentUser,
  cloudCanEdit,
  cloudEmail,
  cloudDisplayName,
  cloudUid,
  onChanged,
  onNotice,
  onOpenCloudLogin,
  onOpenFullResults,
}) => {
  // Teacher scope state
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('ALL');
  const [onlyMyAssignments, setOnlyMyAssignments] = useState<boolean>(false);

  // Cloud access state
  const [cloudAccessChecked, setCloudAccessChecked] = useState(false);
  const [canCloudSync, setCanCloudSync] = useState(cloudCanEdit);
  const [isApprovedTeacher, setIsApprovedTeacher] = useState(false);
  const [teacherAccessDoc, setTeacherAccessDoc] = useState<ApprovedMarkTeacherDoc | null>(null);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [savingMarks, setSavingMarks] = useState(false);

  // Admin teacher authorization modal
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [approvedTeachers, setApprovedTeachers] = useState<ApprovedMarkTeacherDoc[]>([]);
  const [newTeacherEmail, setNewTeacherEmail] = useState('');
  const [newTeacherName, setNewTeacherName] = useState('');
  const [newTeacherRoutineId, setNewTeacherRoutineId] = useState('');
  const [savingTeacherAccess, setSavingTeacherAccess] = useState(false);

  // Selection state
  const [selectedClassName, setSelectedClassName] = useState<string>(
    () => exams[0]?.className || routineState.classes[0]?.name || 'Class 1'
  );
  const [selectedExamId, setSelectedExamId] = useState<string>(() => exams[0]?.id || '');
  const [selectedSection, setSelectedSection] = useState<string>('All');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(() => exams[0]?.subjects[0]?.id || '');

  // Grid filter & search state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StudentFilterMode>('all');
  const [draftMarks, setDraftMarks] = useState<Record<string, StudentMarkEntry>>({});
  const [syncingAtt, setSyncingAtt] = useState(false);

  // Quick create exam modal
  const [quickExamOpen, setQuickExamOpen] = useState(false);
  const [quickExamType, setQuickExamType] = useState<ExamType>('Half-Yearly');
  const [quickExamName, setQuickExamName] = useState('');
  const [quickExamAllClasses, setQuickExamAllClasses] = useState(true);
  const [creatingExam, setCreatingExam] = useState(false);

  // Check cloud mark access when auth changes
  useEffect(() => {
    let active = true;
    void checkTeacherCloudMarkAccess(cloudCanEdit, cloudEmail).then(res => {
      if (!active) return;
      setCanCloudSync(res.canSync);
      setIsApprovedTeacher(res.isApprovedTeacher);
      setTeacherAccessDoc(res.teacherDoc);
      setCloudAccessChecked(true);
    });
    return () => {
      active = false;
    };
  }, [cloudCanEdit, cloudEmail]);

  // Auto-match teacher profile from signed-in email
  useEffect(() => {
    if (!cloudEmail || selectedTeacherId !== 'ALL') return;
    const match = routineState.teachers.find(
      t => t.email && t.email.trim().toLowerCase() === cloudEmail.trim().toLowerCase()
    );
    const linkedId = match?.id || teacherAccessDoc?.teacherId;
    if (linkedId && routineState.teachers.some(t => t.id === linkedId)) {
      setSelectedTeacherId(linkedId);
      setOnlyMyAssignments(true);
    }
  }, [cloudEmail, teacherAccessDoc, routineState.teachers, selectedTeacherId]);

  const selectedTeacher = useMemo(
    () => routineState.teachers.find(t => t.id === selectedTeacherId),
    [routineState.teachers, selectedTeacherId]
  );

  const assignmentScope = useMemo(
    () => getTeacherAssignedClassAndSubjectMap(selectedTeacher, routineState),
    [selectedTeacher, routineState]
  );

  // Class list combining routine classes, active students, and existing exams
  const allClassOptions = useMemo(() => {
    const names = new Set<string>();
    routineState.classes.forEach(c => names.add(c.name));
    exams.forEach(e => names.add(e.className));
    students.filter(s => s.status === 'Active').forEach(s => names.add(s.className));

    const list = Array.from(names);
    if (onlyMyAssignments && selectedTeacher && assignmentScope.classNames.size > 0) {
      const scoped = list.filter(name => assignmentScope.classNames.has(name));
      if (scoped.length > 0) return scoped;
    }
    if (teacherAccessDoc && teacherAccessDoc.allowedClasses.length > 0) {
      const allowedSet = new Set(teacherAccessDoc.allowedClasses);
      const filtered = list.filter(name => allowedSet.has(name));
      if (filtered.length > 0) return filtered;
    }
    return list;
  }, [routineState.classes, exams, students, onlyMyAssignments, selectedTeacher, assignmentScope, teacherAccessDoc]);

  const effectiveClassName = useMemo(() => {
    if (allClassOptions.includes(selectedClassName)) return selectedClassName;
    return allClassOptions[0] || '';
  }, [allClassOptions, selectedClassName]);

  const classExams = useMemo(
    () => exams.filter(e => e.className === effectiveClassName),
    [exams, effectiveClassName]
  );

  const activeExam = useMemo(() => {
    if (classExams.length === 0) return undefined;
    return classExams.find(e => e.id === selectedExamId) || classExams[0];
  }, [classExams, selectedExamId]);

  const activeRule = useMemo(
    () =>
      gradingRules.find(r => r.id === activeExam?.gradingRuleId) ||
      gradingRules.find(r => r.isDefault) ||
      gradingRules[0],
    [gradingRules, activeExam]
  );

  const isWeighted = useMemo(() => isWeightedTermExam(activeExam), [activeExam]);

  const scopedSubjects = useMemo(() => {
    if (!activeExam) return [];
    let list = activeExam.subjects;
    if (onlyMyAssignments && selectedTeacher) {
      const assignedSubNames = assignmentScope.subjectNamesByClass.get(activeExam.className);
      if (assignedSubNames && assignedSubNames.size > 0) {
        const matched = list.filter(s => assignedSubNames.has(s.subjectName.trim().toLowerCase()));
        if (matched.length > 0) list = matched;
      } else if (selectedTeacher.subjectIds.length > 0) {
        const tSubNames = new Set(
          routineState.subjects
            .filter(rs => selectedTeacher.subjectIds.includes(rs.id))
            .map(rs => rs.name.trim().toLowerCase())
        );
        const matched = list.filter(s => tSubNames.has(s.subjectName.trim().toLowerCase()));
        if (matched.length > 0) list = matched;
      }
    }
    if (teacherAccessDoc && teacherAccessDoc.allowedSubjects.length > 0) {
      const allowed = new Set(teacherAccessDoc.allowedSubjects.map(x => x.trim().toLowerCase()));
      const matched = list.filter(s => allowed.has(s.subjectName.trim().toLowerCase()));
      if (matched.length > 0) list = matched;
    }
    return list;
  }, [activeExam, onlyMyAssignments, selectedTeacher, assignmentScope, routineState.subjects, teacherAccessDoc]);

  const activeSubject: ExamSubjectConfig | undefined = useMemo(() => {
    if (scopedSubjects.length === 0) return activeExam?.subjects[0];
    return scopedSubjects.find(s => s.id === selectedSubjectId) || scopedSubjects[0];
  }, [scopedSubjects, activeExam, selectedSubjectId]);

  const activeSubjectCategory = activeSubject
    ? isWeighted
      ? inferSubjectCategory(activeSubject)
      : 'main'
    : 'main';

  // Active students for chosen class & exam section
  const classStudents = useMemo(() => {
    if (!effectiveClassName) return [];
    return students
      .filter(
        s =>
          s.status === 'Active' &&
          s.className === effectiveClassName &&
          (!activeExam ||
            activeExam.sectionName === 'All' ||
            !activeExam.sectionName ||
            s.sectionName === activeExam.sectionName)
      )
      .sort((a, b) => Number(a.rollNumber || 9999) - Number(b.rollNumber || 9999));
  }, [students, effectiveClassName, activeExam]);

  const availableSections = useMemo(
    () => Array.from(new Set(classStudents.map(s => s.sectionName).filter(Boolean))),
    [classStudents]
  );

  const effectiveSection = useMemo(() => {
    if (selectedSection === 'All' || availableSections.includes(selectedSection)) return selectedSection;
    return 'All';
  }, [selectedSection, availableSections]);

  const sectionStudents = useMemo(() => {
    if (effectiveSection === 'All') return classStudents;
    return classStudents.filter(s => s.sectionName === effectiveSection);
  }, [classStudents, effectiveSection]);

  const savedMarkMap = useMemo(() => {
    const map = new Map<string, StudentMarkEntry>();
    if (!activeExam) return map;
    marks.forEach(m => {
      if (m.examId === activeExam.id) {
        map.set(m.id, m);
      }
    });
    return map;
  }, [marks, activeExam]);

  const getEntryForStudent = useCallback(
    (studentId: string): StudentMarkEntry | undefined => {
      if (!activeExam) return undefined;
      const key = `${activeExam.id}__${studentId}`;
      return draftMarks[key] || savedMarkMap.get(key);
    },
    [activeExam, draftMarks, savedMarkMap]
  );

  // Per-subject completion summary for the subject picker cards
  const subjectStatsMap = useMemo(() => {
    const out = new Map<
      string,
      { entered: number; passed: number; absent: number; modified: number; total: number }
    >();
    if (!activeExam || !activeRule) return out;
    const subjectsToCount = activeExam.subjects;
    subjectsToCount.forEach(sub => {
      const cat = isWeighted ? inferSubjectCategory(sub) : 'main';
      let entered = 0;
      let passed = 0;
      let absent = 0;
      let modified = 0;
      sectionStudents.forEach(stu => {
        const key = `${activeExam.id}__${stu.id}`;
        const draft = draftMarks[key];
        const saved = savedMarkMap.get(key);
        const current = draft || saved;
        const sm = current?.subjectMarks[sub.id];
        if (draft) {
          const prevSm = saved?.subjectMarks[sub.id];
          if (JSON.stringify(draft.subjectMarks[sub.id]) !== JSON.stringify(prevSm)) {
            modified++;
          }
        }
        if (sm?.isAbsent) {
          entered++;
          absent++;
        } else if (hasEnteredValue(sm, isWeighted, cat)) {
          entered++;
          const res = computeSubjectResult(sub, current, activeRule, isWeighted);
          if (res.passed) passed++;
        }
      });
      out.set(sub.id, {
        entered,
        passed,
        absent,
        modified,
        total: sectionStudents.length,
      });
    });
    return out;
  }, [activeExam, activeRule, isWeighted, sectionStudents, draftMarks, savedMarkMap]);

  // Filtered students in the interactive grid
  const visibleRows = useMemo(() => {
    if (!activeExam || !activeSubject || !activeRule) return [];
    const q = searchQuery.trim().toLowerCase();

    return sectionStudents
      .map(stu => {
        const entryId = `${activeExam.id}__${stu.id}`;
        const draft = draftMarks[entryId];
        const saved = savedMarkMap.get(entryId);
        const current = draft || saved;
        const detail = current?.subjectMarks[activeSubject.id];
        const entered = hasEnteredValue(detail, isWeighted, activeSubjectCategory);
        const isAbsent = Boolean(detail?.isAbsent);
        const computed = computeSubjectResult(activeSubject, current, activeRule, isWeighted);
        const isModified = Boolean(draft);

        return {
          student: stu,
          entryId,
          current,
          detail,
          entered,
          isAbsent,
          computed,
          isModified,
        };
      })
      .filter(row => {
        if (q) {
          const hay = `${row.student.studentId} ${row.student.admissionNo} ${row.student.nameEn} ${row.student.nameBn || ''} ${row.student.rollNumber}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (statusFilter === 'pending') return !row.entered;
        if (statusFilter === 'entered') return row.entered;
        if (statusFilter === 'modified') return row.isModified;
        if (statusFilter === 'failed') return row.entered && !row.isAbsent && !row.computed.passed;
        if (statusFilter === 'absent') return row.isAbsent;
        return true;
      });
  }, [
    activeExam,
    activeSubject,
    activeRule,
    sectionStudents,
    draftMarks,
    savedMarkMap,
    isWeighted,
    activeSubjectCategory,
    searchQuery,
    statusFilter,
  ]);

  const dirtyEntries = useMemo(() => Object.values(draftMarks), [draftMarks]);
  const dirtyCount = dirtyEntries.length;

  const currentFocusSummary = useMemo(() => {
    if (!activeSubject) return { total: 0, entered: 0, pending: 0, passed: 0, failed: 0, absent: 0 };
    const st = subjectStatsMap.get(activeSubject.id);
    if (!st) return { total: 0, entered: 0, pending: 0, passed: 0, failed: 0, absent: 0 };
    const failed = Math.max(0, st.entered - st.absent - st.passed);
    return {
      total: st.total,
      entered: st.entered,
      pending: Math.max(0, st.total - st.entered),
      passed: st.passed,
      failed,
      absent: st.absent,
    };
  }, [activeSubject, subjectStatsMap]);

  // Mark mutation helpers
  const buildBaseEntry = (stu: StudentRecord): StudentMarkEntry => {
    const id = `${activeExam!.id}__${stu.id}`;
    return (
      draftMarks[id] ||
      savedMarkMap.get(id) || {
        id,
        examId: activeExam!.id,
        studentId: stu.id,
        className: stu.className,
        sectionName: stu.sectionName,
        subjectMarks: {},
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.username,
      }
    );
  };

  const handleWeightedFieldChange = (
    stu: StudentRecord,
    field: 'termFinalRaw' | 'monthlyTestRaw' | 'classTestRaw' | 'attendanceMark',
    rawStr: string
  ) => {
    if (!activeExam || !activeSubject) return;
    const val = rawStr === '' ? undefined : Number(rawStr);
    const clamped =
      val === undefined || Number.isNaN(val)
        ? undefined
        : field === 'termFinalRaw'
        ? Math.max(0, Math.min(100, val))
        : field === 'monthlyTestRaw'
        ? Math.max(0, Math.min(30, val))
        : field === 'classTestRaw'
        ? Math.max(0, Math.min(20, val))
        : Math.max(0, Math.min(5, val));

    const existing = buildBaseEntry(stu);
    const prevSub = existing.subjectMarks[activeSubject.id] || { total: 0 };
    const nextSub = { ...prevSub, [field]: clamped, isAbsent: false };
    const calc = computeWeightedSubjectDetail(nextSub);

    setDraftMarks(prev => ({
      ...prev,
      [existing.id]: {
        ...existing,
        subjectMarks: {
          ...existing.subjectMarks,
          [activeSubject.id]: {
            ...nextSub,
            termFinal65: calc.termFinal65,
            monthlyTest20: calc.monthlyTest20,
            classTest10: calc.classTest10,
            total: calc.total,
          },
        },
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.username,
      },
    }));
  };

  const handleDirectMarkChange = (
    stu: StudentRecord,
    field: 'theory' | 'practical' | 'mcq' | 'total',
    rawStr: string
  ) => {
    if (!activeExam || !activeSubject) return;
    const val = rawStr === '' ? undefined : Number(rawStr);
    const maxAllowed =
      field === 'theory' && activeSubject.theoryFull !== undefined
        ? activeSubject.theoryFull
        : field === 'practical' && activeSubject.practicalFull !== undefined
        ? activeSubject.practicalFull
        : field === 'mcq' && activeSubject.mcqFull !== undefined
        ? activeSubject.mcqFull
        : activeSubject.fullMarks || 100;

    const clamped =
      val === undefined || Number.isNaN(val)
        ? undefined
        : round2(Math.max(0, Math.min(maxAllowed, val)));

    const existing = buildBaseEntry(stu);
    const nextMarks = { ...existing.subjectMarks };
    if (field === 'total' && clamped === undefined) {
      delete nextMarks[activeSubject.id];
    } else {
      const prevSub = nextMarks[activeSubject.id] || { total: 0 };
      const nextSub = { ...prevSub, [field]: clamped, isAbsent: false };
      if (field === 'theory' || field === 'practical' || field === 'mcq') {
        nextSub.total = round2(
          (nextSub.theory || 0) + (nextSub.practical || 0) + (nextSub.mcq || 0)
        );
      }
      nextMarks[activeSubject.id] = nextSub;
    }

    setDraftMarks(prev => ({
      ...prev,
      [existing.id]: {
        ...existing,
        subjectMarks: nextMarks,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.username,
      },
    }));
  };

  const handleToggleAbsent = (stu: StudentRecord) => {
    if (!activeExam || !activeSubject) return;
    const existing = buildBaseEntry(stu);
    const prevSub = existing.subjectMarks[activeSubject.id] || { total: 0 };
    const nextAbsent = !prevSub.isAbsent;
    setDraftMarks(prev => ({
      ...prev,
      [existing.id]: {
        ...existing,
        subjectMarks: {
          ...existing.subjectMarks,
          [activeSubject.id]: {
            ...prevSub,
            isAbsent: nextAbsent,
            total: nextAbsent ? 0 : prevSub.total ?? 0,
          },
        },
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.username,
      },
    }));
  };

  const handleCommentChange = (stu: StudentRecord, comments: string) => {
    if (!activeExam) return;
    const existing = buildBaseEntry(stu);
    setDraftMarks(prev => ({
      ...prev,
      [existing.id]: {
        ...existing,
        comments: comments.slice(0, 500),
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.username,
      },
    }));
  };

  const handleDiscardRow = (entryId: string) => {
    setDraftMarks(prev => {
      const copy = { ...prev };
      delete copy[entryId];
      return copy;
    });
  };

  const handleSaveEntries = useCallback(
    async (entriesToSave: StudentMarkEntry[]) => {
      if (!activeExam || entriesToSave.length === 0) return;
      setSavingMarks(true);
      try {
        await erpDb.marks.bulkPut(entriesToSave);
        await recordErpAudit({
          actorUsername: currentUser.username,
          actorRole: currentUser.role,
          action: 'update',
          module: 'Teacher Mark Entry',
          targetId: activeExam.id,
          summary: `Updated marks for ${entriesToSave.length} students in ${activeExam.name} (${activeSubject?.subjectName || 'Subject'})`,
        });

        let cloudMsg = '';
        if (canCloudSync && cloudEmail && cloudUid) {
          const studentsById = new Map(students.map(s => [s.id, s]));
          const cloudRes = await syncMarksBatchToCloud({
            exam: activeExam,
            entries: entriesToSave,
            studentsById,
            actor: {
              uid: cloudUid,
              email: cloudEmail,
              name: cloudDisplayName || currentUser.username,
            },
          });
          if (cloudRes.offline) {
            cloudMsg = tr(lang, ' (অফলাইন সেভ — নেটওয়ার্ক ফিরলে সিঙ্ক করুন)', ' (saved locally; offline)');
          } else if (cloudRes.synced > 0) {
            cloudMsg = tr(lang, ' ও ক্লাউডে সিঙ্ক হয়েছে', ' & synced to cloud');
          }
        }

        const savedIds = new Set(entriesToSave.map(e => e.id));
        setDraftMarks(prev => {
          const next = { ...prev };
          savedIds.forEach(id => delete next[id]);
          return next;
        });

        onChanged();
        onNotice(
          tr(
            lang,
            `${entriesToSave.length} জন শিক্ষার্থীর নম্বর সংরক্ষিত${cloudMsg}।`,
            `Saved marks for ${entriesToSave.length} student(s)${cloudMsg}.`
          )
        );
      } catch (err) {
        onNotice(
          err instanceof Error
            ? err.message
            : tr(lang, 'নম্বর সংরক্ষণ করতে সমস্যা হয়েছে।', 'Failed to save marks.')
        );
      } finally {
        setSavingMarks(false);
      }
    },
    [
      activeExam,
      activeSubject,
      canCloudSync,
      cloudEmail,
      cloudUid,
      cloudDisplayName,
      currentUser,
      students,
      lang,
      onChanged,
      onNotice,
    ]
  );

  // Ctrl+S / Cmd+S keyboard save shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (dirtyEntries.length > 0) {
          e.preventDefault();
          void handleSaveEntries(dirtyEntries);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dirtyEntries, handleSaveEntries]);

  const handleSyncAttendanceToFocusedSubject = async () => {
    if (!activeExam || !activeSubject || !isWeighted || activeSubjectCategory !== 'main') return;
    setSyncingAtt(true);
    try {
      const [attRecords, qrLogs] = await Promise.all([
        erpDb.studentAttendance.where('className').equals(activeExam.className).toArray(),
        erpDb.qrAttendanceLogs.where('className').equals(activeExam.className).toArray(),
      ]);

      const nextDrafts = { ...draftMarks };
      let updatedCount = 0;

      sectionStudents.forEach(stu => {
        const dateStatus = new Map<string, 'Present' | 'Late' | 'Absent' | 'Leave'>();
        attRecords
          .filter(r => r.sectionName === stu.sectionName)
          .forEach(r => {
            const st = r.records?.[stu.id];
            if (st) dateStatus.set(r.date, st);
          });
        qrLogs
          .filter(l => l.studentDbId === stu.id || l.studentId === stu.studentId)
          .forEach(l => {
            if (l.status === 'Present' || l.status === 'Late' || l.status === 'Absent' || l.status === 'Leave') {
              dateStatus.set(l.date, l.status);
            }
          });
        if (dateStatus.size === 0) return;

        const workingDays = dateStatus.size;
        const presentDays = Array.from(dateStatus.values()).filter(
          st => st === 'Present' || st === 'Late'
        ).length;
        const attMark = round2(Math.min(5, (presentDays / workingDays) * 5));

        const id = `${activeExam.id}__${stu.id}`;
        const existing = nextDrafts[id] || savedMarkMap.get(id) || {
          id,
          examId: activeExam.id,
          studentId: stu.id,
          className: stu.className,
          sectionName: stu.sectionName,
          subjectMarks: {},
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser.username,
        };

        const prevSub = existing.subjectMarks[activeSubject.id] || { total: 0 };
        const updatedSub = { ...prevSub, attendanceMark: attMark, isAbsent: false };
        const calc = computeWeightedSubjectDetail(updatedSub);

        nextDrafts[id] = {
          ...existing,
          workingDays,
          presentDays,
          subjectMarks: {
            ...existing.subjectMarks,
            [activeSubject.id]: {
              ...updatedSub,
              termFinal65: calc.termFinal65,
              monthlyTest20: calc.monthlyTest20,
              classTest10: calc.classTest10,
              total: calc.total,
            },
          },
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser.username,
        };
        updatedCount++;
      });

      setDraftMarks(nextDrafts);
      onNotice(
        updatedCount > 0
          ? tr(
              lang,
              `${updatedCount} জন শিক্ষার্থীর উপস্থিতি নম্বর (${activeSubject.subjectName}) আপডেট হয়েছে — সংরক্ষণ করুন।`,
              `Synced 5-mark attendance for ${updatedCount} students in ${activeSubject.subjectName}.`
            )
          : tr(lang, 'এই শ্রেণির কোনো হাজিরা রেকর্ড পাওয়া যায়নি।', 'No attendance records found for this class.')
      );
    } finally {
      setSyncingAtt(false);
    }
  };

  const handleSyncWithCloud = async () => {
    if (!canCloudSync) {
      onOpenCloudLogin();
      return;
    }
    setSyncingCloud(true);
    try {
      // Push any local saved marks for active exam if present, then pull cloud updates
      if (activeExam && cloudEmail && cloudUid) {
        const localExamMarks = marks.filter(m => m.examId === activeExam.id);
        if (localExamMarks.length > 0) {
          const studentsById = new Map(students.map(s => [s.id, s]));
          await syncMarksBatchToCloud({
            exam: activeExam,
            entries: localExamMarks,
            studentsById,
            actor: {
              uid: cloudUid,
              email: cloudEmail,
              name: cloudDisplayName || currentUser.username,
            },
          });
        } else {
          await syncExamToCloud(activeExam, {
            email: cloudEmail,
            name: cloudDisplayName || currentUser.username,
          });
        }
      }
      const res = await pullExamsAndMarksFromCloud();
      onChanged();
      if (res.offline) {
        onNotice(tr(lang, 'ইন্টারনেট সংযোগ নেই — অফলাইন মোডে কাজ চলছে।', 'Currently offline — working locally.'));
      } else {
        onNotice(
          tr(
            lang,
            `ক্লাউড সিঙ্ক সম্পন্ন: ${res.examsPulled}টি পরীক্ষা, ${res.marksPulled}টি নম্বর রেকর্ড হালনাগাদ।`,
            `Cloud sync complete: ${res.examsPulled} exams, ${res.marksPulled} mark records updated.`
          )
        );
      }
    } catch (err) {
      onNotice(
        err instanceof Error
          ? err.message
          : tr(lang, 'ক্লাউড সিঙ্ক ব্যর্থ হয়েছে।', 'Cloud sync failed.')
      );
    } finally {
      setSyncingCloud(false);
    }
  };

  const handleCreateQuickExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickExamAllClasses && !effectiveClassName) return;
    setCreatingExam(true);
    try {
      const now = new Date().toISOString();
      const baseTs = Date.now();
      const examTitle =
        quickExamName.trim() || `${quickExamType} Examination ${academicYear}`;
      const examTitleBn =
        quickExamType === 'Annual'
          ? `বার্ষিক পরীক্ষা ${academicYear}`
          : quickExamType === 'Half-Yearly'
          ? `অর্ধবার্ষিক পরীক্ষা ${academicYear}`
          : examTitle;
      const defaultRuleId =
        gradingRules.find(r => r.isDefault)?.id || gradingRules[0]?.id || 'rule-bd-standard';

      if (quickExamAllClasses) {
        const targetClasses = getPlayToTenTargetClasses(routineState.classes);
        const batch: ExamRecord[] = targetClasses.map((cls, idx) => ({
          id: `exm-${baseTs}-${idx}-${cls.name.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
          name: examTitle,
          nameBn: examTitleBn,
          examType: quickExamType,
          academicYear,
          className: cls.name,
          sectionName: 'All',
          startDate: now.slice(0, 10),
          publishDate: now.slice(0, 10),
          subjects: buildSubjectsForClassName({
            className: cls.name,
            classes: routineState.classes,
            subjects: routineState.subjects,
            examType: quickExamType,
          }),
          gradingRuleId: defaultRuleId,
          isPublished: false,
          createdAt: now,
          updatedAt: now,
        }));

        await erpDb.exams.bulkPut(batch);
        if (canCloudSync && cloudEmail) {
          for (const ex of batch) {
            await syncExamToCloud(ex, {
              email: cloudEmail,
              name: cloudDisplayName || currentUser.username,
            }).catch(() => {});
          }
        }
        await recordErpAudit({
          actorUsername: currentUser.username,
          actorRole: currentUser.role,
          action: 'create',
          module: 'Teacher Mark Entry',
          targetId: batch[0]?.id,
          summary: `Quick-created exam ${examTitle} for all ${batch.length} classes (Play to Ten)`,
        });

        const matchedFocus = batch.find(b => b.className === effectiveClassName) || batch[0];
        if (matchedFocus) {
          setSelectedExamId(matchedFocus.id);
          setSelectedSubjectId(matchedFocus.subjects[0]?.id || '');
        }
        setQuickExamOpen(false);
        setQuickExamName('');
        onChanged();
        onNotice(
          tr(
            lang,
            `Play থেকে Class 10 পর্যন্ত ${batch.length}টি শ্রেণির পরীক্ষা তৈরি হয়েছে।`,
            `Created exam across all ${batch.length} classes (Play to Ten).`
          )
        );
        return;
      }

      const newExam: ExamRecord = {
        id: `exm-${baseTs}`,
        name: examTitle,
        nameBn: examTitleBn,
        examType: quickExamType,
        academicYear,
        className: effectiveClassName,
        sectionName: 'All',
        startDate: now.slice(0, 10),
        publishDate: now.slice(0, 10),
        subjects: buildSubjectsForClassName({
          className: effectiveClassName,
          classes: routineState.classes,
          subjects: routineState.subjects,
          examType: quickExamType,
        }),
        gradingRuleId: defaultRuleId,
        isPublished: false,
        createdAt: now,
        updatedAt: now,
      };

      await erpDb.exams.put(newExam);
      if (canCloudSync && cloudEmail) {
        await syncExamToCloud(newExam, {
          email: cloudEmail,
          name: cloudDisplayName || currentUser.username,
        }).catch(() => {});
      }
      await recordErpAudit({
        actorUsername: currentUser.username,
        actorRole: currentUser.role,
        action: 'create',
        module: 'Teacher Mark Entry',
        targetId: newExam.id,
        summary: `Quick-created exam ${newExam.name} for ${effectiveClassName}`,
      });

      setSelectedExamId(newExam.id);
      setSelectedSubjectId(newExam.subjects[0]?.id || '');
      setQuickExamOpen(false);
      setQuickExamName('');
      onChanged();
      onNotice(tr(lang, `${effectiveClassName}-এর জন্য পরীক্ষা তৈরি হয়েছে।`, `Exam created for ${effectiveClassName}.`));
    } finally {
      setCreatingExam(false);
    }
  };

  const handleOpenTeacherAccessModal = async () => {
    setAccessModalOpen(true);
    try {
      const list = await listApprovedMarkTeachers();
      setApprovedTeachers(list);
    } catch {
      setApprovedTeachers([]);
    }
  };

  const handleAddApprovedTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloudEmail || !newTeacherEmail.trim() || !newTeacherName.trim()) return;
    setSavingTeacherAccess(true);
    try {
      await upsertApprovedMarkTeacher({
        email: newTeacherEmail.trim(),
        name: newTeacherName.trim(),
        teacherId: newTeacherRoutineId || undefined,
        status: 'active',
        allowedClasses: [],
        allowedSubjects: [],
        actorEmail: cloudEmail,
      });
      const updated = await listApprovedMarkTeachers();
      setApprovedTeachers(updated);
      setNewTeacherEmail('');
      setNewTeacherName('');
      setNewTeacherRoutineId('');
      onNotice(tr(lang, 'শিক্ষকের ক্লাউড মার্ক এন্ট্রি অনুমোদন যুক্ত হয়েছে।', 'Teacher mark-entry access granted.'));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : tr(lang, 'অনুমোদন সংরক্ষণ করা যায়নি।', 'Failed to save access.'));
    } finally {
      setSavingTeacherAccess(false);
    }
  };

  const handleToggleApprovedTeacherStatus = async (docItem: ApprovedMarkTeacherDoc) => {
    if (!cloudEmail) return;
    const nextStatus = docItem.status === 'active' ? 'paused' : 'active';
    await upsertApprovedMarkTeacher({
      email: docItem.email,
      name: docItem.name,
      teacherId: docItem.teacherId,
      status: nextStatus,
      allowedClasses: docItem.allowedClasses,
      allowedSubjects: docItem.allowedSubjects,
      actorEmail: cloudEmail,
    });
    setApprovedTeachers(await listApprovedMarkTeachers());
  };

  const handleRemoveApprovedTeacher = async (email: string) => {
    await removeApprovedMarkTeacher(email);
    setApprovedTeachers(await listApprovedMarkTeachers());
  };

  const hasSubComponentBreakdown = Boolean(
    !isWeighted &&
      activeSubject &&
      (activeSubject.theoryFull !== undefined ||
        activeSubject.practicalFull !== undefined ||
        activeSubject.mcqFull !== undefined)
  );

  return (
    <div className="space-y-4">
      {/* Header Surface */}
      <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-stone-900 dark:text-white tracking-tight">
              {tr(lang, 'শিক্ষক নম্বর এন্ট্রি পোর্টাল', 'Teacher Mark Entry Portal')}
            </h2>
            <span className="text-xs text-stone-500 dark:text-slate-400">
              · {academicYear}
              {cloudAccessChecked && (
                <>
                  {' · '}
                  {canCloudSync ? (
                    <span className="text-emerald-700 dark:text-emerald-400 font-medium inline-flex items-center gap-1">
                      <Cloud className="w-3.5 h-3.5 inline" />
                      {isApprovedTeacher
                        ? tr(lang, 'অনুমোদিত শিক্ষক ক্লাউড সিঙ্ক', 'Approved Teacher Cloud Sync')
                        : tr(lang, 'ক্লাউড সিঙ্ক সক্রিয়', 'Cloud Sync Active')}
                    </span>
                  ) : (
                    <span className="text-stone-500 dark:text-slate-400 inline-flex items-center gap-1">
                      <CloudOff className="w-3.5 h-3.5 inline" />
                      {tr(lang, 'লোকাল অফলাইন মোড', 'Local Offline Mode')}
                    </span>
                  )}
                </>
              )}
            </span>
          </div>
          <p className="text-xs text-stone-500 dark:text-slate-400">
            {tr(
              lang,
              'আপনার শ্রেণি ও বিষয় নির্বাচন করে দ্রুত নম্বর লিখুন, আপডেট করুন এবং সংরক্ষণ করুন।',
              'Select your class and subject to enter, calculate, and update student marks interactively.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {cloudCanEdit && (
            <button
              type="button"
              onClick={() => void handleOpenTeacherAccessModal()}
              className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 text-stone-700 dark:text-slate-200 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
              <span>{tr(lang, 'শিক্ষক ক্লাউড অ্যাক্সেস', 'Teacher Cloud Access')}</span>
            </button>
          )}

          {canCloudSync ? (
            <button
              type="button"
              disabled={syncingCloud}
              onClick={() => void handleSyncWithCloud()}
              className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 text-stone-700 dark:text-slate-200 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingCloud ? 'animate-spin' : ''}`} />
              <span>{tr(lang, 'ক্লাউড সিঙ্ক', 'Sync Cloud')}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenCloudLogin}
              className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 text-stone-700 dark:text-slate-200 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
              <span>{tr(lang, 'ক্লাউড সাইন ইন', 'Cloud Sign In')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenFullResults}
            className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 text-stone-700 dark:text-slate-200 font-semibold whitespace-nowrap"
          >
            {tr(lang, 'পূর্ণাঙ্গ ফলাফল ও ট্যাবুলেশন', 'Full Tabulation & Reports')}
          </button>
        </div>
      </div>

      {/* Step 1: Teacher Profile + Interactive Class & Exam Selection */}
      <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-stone-100 dark:border-slate-800">
          {/* Teacher Profile & Assignment Scope */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="font-semibold text-stone-700 dark:text-slate-300 flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
              <span>{tr(lang, 'শিক্ষক প্রোফাইল:', 'Teacher Profile:')}</span>
            </label>
            <select
              value={selectedTeacherId}
              onChange={e => {
                const nextId = e.target.value;
                setSelectedTeacherId(nextId);
                setOnlyMyAssignments(nextId !== 'ALL');
              }}
              className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-800 dark:text-slate-100 font-medium"
            >
              <option value="ALL">{tr(lang, 'সকল শিক্ষক / সব শ্রেণি', 'All Teachers / All Classes')}</option>
              {routineState.teachers.map(t => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.initials})
                </option>
              ))}
            </select>

            {selectedTeacher && (
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-stone-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setOnlyMyAssignments(true)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    onlyMyAssignments
                      ? 'bg-white dark:bg-slate-900 text-[#145343] dark:text-emerald-400 shadow-xs'
                      : 'text-stone-600 dark:text-slate-300'
                  }`}
                >
                  {tr(lang, 'আমার বরাদ্দকৃত শ্রেণি', 'My Assigned')}
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyMyAssignments(false)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    !onlyMyAssignments
                      ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs'
                      : 'text-stone-600 dark:text-slate-300'
                  }`}
                >
                  {tr(lang, 'সকল শ্রেণি', 'All Classes')}
                </button>
              </div>
            )}
          </div>

          {/* Exam & Section Selectors + Quick Exam Creation */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-stone-600 dark:text-slate-300">
              {tr(lang, 'পরীক্ষা:', 'Exam:')}
            </span>
            {classExams.length > 0 ? (
              <select
                value={activeExam?.id || ''}
                onChange={e => {
                  const next = classExams.find(x => x.id === e.target.value);
                  setSelectedExamId(e.target.value);
                  if (next?.subjects[0]) setSelectedSubjectId(next.subjects[0].id);
                  setDraftMarks({});
                }}
                className="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold text-stone-900 dark:text-white"
              >
                {classExams.map(ex => (
                  <option key={ex.id} value={ex.id}>
                    {ex.name} ({ex.examType})
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-amber-700 dark:text-amber-400 font-medium">
                {tr(lang, 'এই শ্রেণির পরীক্ষা নেই', 'No exam for class')}
              </span>
            )}

            <button
              type="button"
              onClick={() => {
                setQuickExamName(`${quickExamType} Examination ${academicYear}`);
                setQuickExamOpen(true);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-[#145343]/10 dark:bg-emerald-950/60 hover:bg-[#145343]/15 text-[#145343] dark:text-emerald-300 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{tr(lang, 'নতুন পরীক্ষা', 'Quick Exam')}</span>
            </button>

            {availableSections.length > 0 && (
              <>
                <span className="font-semibold text-stone-600 dark:text-slate-300 ml-1">
                  {tr(lang, 'সেকশন:', 'Section:')}
                </span>
                <select
                  value={effectiveSection}
                  onChange={e => setSelectedSection(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                >
                  <option value="All">{tr(lang, 'সকল সেকশন', 'All Sections')}</option>
                  {availableSections.map(sec => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
        </div>

        {/* Interactive Class Selector Buttons */}
        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-stone-600 dark:text-slate-300">
            {tr(lang, '১. শ্রেণি নির্বাচন করুন', '1. Select Class')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {allClassOptions.map(clsName => {
              const active = effectiveClassName === clsName;
              const clsStudentCount = students.filter(
                s => s.status === 'Active' && s.className === clsName
              ).length;
              const clsExamCount = exams.filter(e => e.className === clsName).length;
              return (
                <button
                  key={clsName}
                  type="button"
                  onClick={() => {
                    if (dirtyCount > 0 && clsName !== effectiveClassName) {
                      setDraftMarks({});
                    }
                    setSelectedClassName(clsName);
                    const firstEx = exams.find(e => e.className === clsName);
                    if (firstEx) {
                      setSelectedExamId(firstEx.id);
                      setSelectedSubjectId(firstEx.subjects[0]?.id || '');
                    }
                    setSelectedSection('All');
                  }}
                  className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap ${
                    active
                      ? 'bg-[#145343] dark:bg-emerald-700 text-white border-[#145343] dark:border-emerald-700'
                      : 'bg-stone-50 dark:bg-slate-900/70 border-stone-200 dark:border-slate-700 text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{clsName}</span>
                  <span
                    className={`text-[11px] font-mono tabular-nums ${
                      active ? 'text-white/80' : 'text-stone-400 dark:text-slate-400'
                    }`}
                  >
                    {formatNum(clsStudentCount, lang)}
                    {clsExamCount === 0 ? ` · ${tr(lang, '০ পরীক্ষা', '0 exam')}` : ''}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Interactive Subject Selector Grid */}
        {activeExam && (
          <div className="space-y-1.5 pt-2 border-t border-stone-100 dark:border-slate-800">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-stone-600 dark:text-slate-300">
                {tr(lang, '২. বিষয় নির্বাচন করুন', '2. Select Subject')}
              </span>
              <span className="text-[11px] text-stone-500 dark:text-slate-400">
                {isWeighted
                  ? tr(
                      lang,
                      'মূল্যায়ন সূত্র: TF (৬৫%) + MT (২০) + CT (১০) + উপস্থিতি (৫) = ১০০',
                      'Weighted Formula: TF (65%) + MT (20) + CT (10) + Att (5) = 100'
                    )
                  : tr(lang, 'স্ট্যান্ডার্ড নম্বর এন্ট্রি', 'Standard Exam Format')}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
              {scopedSubjects.map(sub => {
                const active = activeSubject?.id === sub.id;
                const stats = subjectStatsMap.get(sub.id) || {
                  entered: 0,
                  passed: 0,
                  absent: 0,
                  modified: 0,
                  total: sectionStudents.length,
                };
                const pct = stats.total > 0 ? Math.round((stats.entered / stats.total) * 100) : 0;
                const subCat = isWeighted ? inferSubjectCategory(sub) : 'main';

                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setSelectedSubjectId(sub.id)}
                    className={`p-3 rounded-xl border text-left transition-colors space-y-2 ${
                      active
                        ? 'bg-[#145343]/8 dark:bg-emerald-950/50 border-[#145343] dark:border-emerald-500'
                        : 'bg-stone-50/70 dark:bg-slate-900/50 border-stone-200 dark:border-slate-800 hover:bg-stone-100/80 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-stone-900 dark:text-white truncate">
                          {sub.subjectName}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          {isWeighted
                            ? subCat === 'evaluation'
                              ? tr(lang, 'মূল্যায়ন', 'Evaluation')
                              : tr(lang, 'মূল বিষয়', 'Main 65/20/10/5')
                            : `${tr(lang, 'পূর্ণমান', 'Full')} ${sub.fullMarks}`}
                          {' · '}
                          {tr(lang, 'পাস', 'Pass')} {sub.passMarks}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-mono font-bold tabular-nums shrink-0 ${
                          pct === 100 && stats.total > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : active
                            ? 'text-[#145343] dark:text-emerald-400'
                            : 'text-stone-600 dark:text-slate-300'
                        }`}
                      >
                        {formatNum(stats.entered, lang)}/{formatNum(stats.total, lang)}
                      </span>
                    </div>

                    <div className="h-1.5 w-full rounded-full bg-stone-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-200 ${
                          pct === 100 && stats.total > 0
                            ? 'bg-emerald-600 dark:bg-emerald-500'
                            : 'bg-[#145343] dark:bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Empty Exam State */}
      {!activeExam ? (
        <div className="rounded-xl border border-dashed border-stone-300 dark:border-slate-700 bg-white dark:bg-[#141a20] p-10 text-center space-y-3">
          <BookOpen className="w-8 h-8 mx-auto text-stone-400" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-stone-900 dark:text-white">
              {tr(
                lang,
                `${effectiveClassName} শ্রেণির জন্য এখনো কোনো পরীক্ষা তৈরি করা হয়নি`,
                `No examination configured yet for ${effectiveClassName}`
              )}
            </h3>
            <p className="text-xs text-stone-500 dark:text-slate-400 max-w-md mx-auto">
              {tr(
                lang,
                'নিচের বাটনে ক্লিক করে শ্রেণির রুটিনের বিষয়সহ ১ ক্লিকেই পরীক্ষা তৈরি করুন এবং নম্বর এন্ট্রি শুরু করুন।',
                'Create an examination for this class in one click using its routine subjects to begin entering marks.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setQuickExamName(`${quickExamType} Examination ${academicYear}`);
              setQuickExamOpen(true);
            }}
            className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>{tr(lang, `${effectiveClassName}-এর পরীক্ষা তৈরি করুন`, `Create Exam for ${effectiveClassName}`)}</span>
          </button>
        </div>
      ) : (
        /* Step 3: Interactive Mark Entry Table */
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 space-y-4">
          {/* Toolbar: Subject Metrics + Search + Status Filter + Batch Actions */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3 border-b border-stone-200 dark:border-slate-800">
            <div className="space-y-1">
              <div className="text-sm font-bold text-stone-900 dark:text-white">
                {activeSubject?.subjectName || tr(lang, 'বিষয়', 'Subject')}
                <span className="font-normal text-stone-500 dark:text-slate-400">
                  {' · '}
                  {activeExam.className}
                  {effectiveSection !== 'All' ? ` (${effectiveSection})` : ''}
                  {' · '}
                  {activeExam.name}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-600 dark:text-slate-300 tabular-nums">
                <span>
                  {tr(lang, 'মোট শিক্ষার্থী:', 'Students:')} <strong>{formatNum(currentFocusSummary.total, lang)}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {tr(lang, 'এন্ট্রি সম্পন্ন:', 'Entered:')}{' '}
                  <strong className="text-[#145343] dark:text-emerald-400">
                    {formatNum(currentFocusSummary.entered, lang)}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {tr(lang, 'বাকি:', 'Pending:')}{' '}
                  <strong className="text-amber-700 dark:text-amber-400">
                    {formatNum(currentFocusSummary.pending, lang)}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {tr(lang, 'পাস:', 'Passed:')}{' '}
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    {formatNum(currentFocusSummary.passed, lang)}
                  </strong>
                </span>
                {currentFocusSummary.failed > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {tr(lang, 'অকৃতকার্য:', 'Failed:')}{' '}
                      <strong className="text-rose-600 dark:text-rose-400">
                        {formatNum(currentFocusSummary.failed, lang)}
                      </strong>
                    </span>
                  </>
                )}
                {dirtyCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">
                      {tr(lang, `অসংরক্ষিত পরিবর্তন: ${formatNum(dirtyCount, lang)}`, `Unsaved rows: ${dirtyCount}`)}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {isWeighted && activeSubjectCategory === 'main' && (
                <button
                  type="button"
                  disabled={syncingAtt || sectionStudents.length === 0}
                  onClick={() => void handleSyncAttendanceToFocusedSubject()}
                  className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingAtt ? 'animate-spin' : ''}`} />
                  <span>{tr(lang, 'হাজিরা → ৫ নম্বর সিঙ্ক', 'Sync Attendance (5)')}</span>
                </button>
              )}

              {dirtyCount > 0 && (
                <button
                  type="button"
                  onClick={() => setDraftMarks({})}
                  className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800 text-stone-600 dark:text-slate-300 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'বাতিল করুন', 'Discard')}</span>
                </button>
              )}

              <button
                type="button"
                disabled={dirtyCount === 0 || savingMarks}
                onClick={() => void handleSaveEntries(dirtyEntries)}
                className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white font-bold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {savingMarks
                    ? tr(lang, 'সংরক্ষণ হচ্ছে...', 'Saving...')
                    : tr(lang, 'পরিবর্তন সংরক্ষণ করুন', 'Save Changes')}
                  {dirtyCount > 0 ? ` (${formatNum(dirtyCount, lang)})` : ''}
                </span>
              </button>
            </div>
          </div>

          {/* Search & Status Filter Strip */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-stone-100 dark:bg-slate-900 text-xs">
              {(
                [
                  { id: 'all', bn: 'সকল', en: 'All' },
                  { id: 'pending', bn: 'বাকি', en: 'Pending' },
                  { id: 'entered', bn: 'এন্ট্রি করা', en: 'Entered' },
                  { id: 'modified', bn: 'পরিবর্তিত', en: 'Modified' },
                  { id: 'failed', bn: 'ফেল', en: 'Failed' },
                  { id: 'absent', bn: 'অনুপস্থিত', en: 'Absent' },
                ] as const
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-white dark:bg-slate-800 text-[#145343] dark:text-emerald-400 shadow-xs'
                      : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
                  }`}
                >
                  {lang === 'bn' ? tab.bn : tab.en}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-80 text-xs">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={tr(lang, 'রোল, আইডি বা নাম দিয়ে খুঁজুন...', 'Search by Roll, ID, or Name...')}
                className="w-full pl-8 pr-8 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-[#145343]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Interactive Student Table */}
          {sectionStudents.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 dark:border-slate-700 p-8 text-center space-y-2">
              <Users className="w-7 h-7 mx-auto text-stone-400" />
              <div className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                {tr(
                  lang,
                  `${effectiveClassName} শ্রেণিতে কোনো সক্রিয় শিক্ষার্থী পাওয়া যায়নি।`,
                  `No active students found in ${effectiveClassName}.`
                )}
              </div>
              <div className="text-[11px] text-stone-500 dark:text-slate-400">
                {tr(
                  lang,
                  'শিক্ষার্থী ডিরেক্টরি থেকে শিক্ষার্থী ভর্তি বা শ্রেণি হালনাগাদ করুন।',
                  'Enroll students or verify class names in Student Directory.'
                )}
              </div>
            </div>
          ) : visibleRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 dark:border-slate-700 p-8 text-center text-xs text-stone-500 dark:text-slate-400">
              {tr(
                lang,
                'বর্তমান ফিল্টার বা সার্চে কোনো শিক্ষার্থী পাওয়া যায়নি।',
                'No students match the current filter or search.'
              )}
            </div>
          ) : (
            <div className="overflow-x-auto border border-stone-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-[#145343] text-white border-b border-emerald-900">
                    <th className="px-3 py-2.5 w-14 text-center">{tr(lang, 'রোল', 'Roll')}</th>
                    <th className="px-3 py-2.5 min-w-[230px]">{tr(lang, 'শিক্ষার্থী ও আইডি', 'Student & ID')}</th>

                    {isWeighted && activeSubjectCategory === 'main' ? (
                      <>
                        <th className="px-2 py-2.5 text-center w-24">
                          TF (100)
                          <span className="block text-[10px] font-normal text-white/75">→ 65%</span>
                        </th>
                        <th className="px-2 py-2.5 text-center w-24">
                          MT (30)
                          <span className="block text-[10px] font-normal text-white/75">→ 20</span>
                        </th>
                        <th className="px-2 py-2.5 text-center w-24">
                          CT (20)
                          <span className="block text-[10px] font-normal text-white/75">→ 10</span>
                        </th>
                        <th className="px-2 py-2.5 text-center w-20">
                          Att (5)
                          <span className="block text-[10px] font-normal text-white/75">Max 5</span>
                        </th>
                        <th className="px-2 py-2.5 text-right w-20">
                          {tr(lang, 'মোট (১০০)', 'Total')}
                        </th>
                      </>
                    ) : hasSubComponentBreakdown && activeSubject ? (
                      <>
                        {activeSubject.theoryFull !== undefined && (
                          <th className="px-2 py-2.5 text-center w-24">
                            {tr(lang, 'লিখিত', 'Theory')} ({activeSubject.theoryFull})
                          </th>
                        )}
                        {activeSubject.mcqFull !== undefined && (
                          <th className="px-2 py-2.5 text-center w-24">
                            MCQ ({activeSubject.mcqFull})
                          </th>
                        )}
                        {activeSubject.practicalFull !== undefined && (
                          <th className="px-2 py-2.5 text-center w-24">
                            {tr(lang, 'ব্যবহারিক', 'Pract.')} ({activeSubject.practicalFull})
                          </th>
                        )}
                        <th className="px-2 py-2.5 text-right w-20">{tr(lang, 'মোট', 'Total')}</th>
                      </>
                    ) : (
                      <th className="px-3 py-2.5 text-center w-36">
                        {tr(lang, 'প্রাপ্ত নম্বর', 'Marks')} ({activeSubject?.fullMarks ?? 100})
                      </th>
                    )}

                    <th className="px-2 py-2.5 text-center w-16">{tr(lang, 'অনুপ.', 'AB')}</th>
                    <th className="px-2 py-2.5 text-right w-16">GPA</th>
                    <th className="px-2 py-2.5 text-center w-24">{tr(lang, 'ফলাফল', 'Status')}</th>
                    <th className="px-2 py-2.5 min-w-[140px]">{tr(lang, 'মন্তব্য', 'Note')}</th>
                    <th className="px-2 py-2.5 text-right w-24">{tr(lang, 'অবস্থা', 'Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-slate-800/80">
                  {visibleRows.map((row, rowIndex) => {
                    const { student: stu, entryId, detail, entered, isAbsent, computed, isModified, current } = row;
                    const weightedCalc = computeWeightedSubjectDetail(detail);
                    const totalRows = visibleRows.length;

                    return (
                      <tr
                        key={stu.id}
                        className={`transition-colors ${
                          isModified
                            ? 'bg-amber-50/70 dark:bg-amber-950/20'
                            : rowIndex % 2 === 1
                            ? 'bg-stone-50/50 dark:bg-slate-900/25'
                            : 'bg-white dark:bg-transparent'
                        } hover:bg-[#145343]/5 dark:hover:bg-emerald-950/25`}
                      >
                        {/* Roll */}
                        <td className="px-3 py-2 text-center font-mono font-bold tabular-nums text-stone-800 dark:text-slate-100">
                          {formatNum(stu.rollNumber || '-', lang)}
                        </td>

                        {/* Student Avatar + Name + ID + Section */}
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {stu.photoDataUrl ? (
                              <img
                                src={stu.photoDataUrl}
                                alt={stu.nameEn}
                                referrerPolicy="no-referrer"
                                className="w-8 h-8 rounded-full object-cover border border-stone-200 dark:border-slate-700 shrink-0"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700 flex items-center justify-center text-[11px] font-bold text-[#145343] dark:text-emerald-400 shrink-0">
                                {(stu.nameEn || 'S').slice(0, 2).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold text-stone-900 dark:text-white truncate">
                                {lang === 'bn' && stu.nameBn ? stu.nameBn : stu.nameEn}
                              </div>
                              <div className="text-[11px] text-stone-500 dark:text-slate-400 truncate tabular-nums">
                                <span className="font-mono">{stu.studentId}</span>
                                {' · '}
                                <span>{tr(lang, 'শাখা', 'Sec')}: {stu.sectionName}</span>
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* Mark Inputs */}
                        {isWeighted && activeSubjectCategory === 'main' ? (
                          <>
                            <td className="px-2 py-2 text-center">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.5"
                                disabled={isAbsent}
                                value={detail?.termFinalRaw ?? ''}
                                data-portal-nav={`tf::${rowIndex}`}
                                onKeyDown={e => handlePortalGridKeyDown(e, rowIndex, 'tf', totalRows)}
                                onChange={e => handleWeightedFieldChange(stu, 'termFinalRaw', e.target.value)}
                                placeholder="0-100"
                                className="w-16 px-1.5 py-1 text-center font-mono tabular-nums rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40"
                              />
                              <div className="text-[10px] font-mono tabular-nums text-stone-400 mt-0.5">
                                {isAbsent ? '-' : weightedCalc.termFinal65.toFixed(1)}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-center">
                              <input
                                type="number"
                                min={0}
                                max={30}
                                step="0.5"
                                disabled={isAbsent}
                                value={detail?.monthlyTestRaw ?? ''}
                                data-portal-nav={`mt::${rowIndex}`}
                                onKeyDown={e => handlePortalGridKeyDown(e, rowIndex, 'mt', totalRows)}
                                onChange={e => handleWeightedFieldChange(stu, 'monthlyTestRaw', e.target.value)}
                                placeholder="0-30"
                                className="w-16 px-1.5 py-1 text-center font-mono tabular-nums rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40"
                              />
                              <div className="text-[10px] font-mono tabular-nums text-stone-400 mt-0.5">
                                {isAbsent ? '-' : weightedCalc.monthlyTest20.toFixed(1)}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-center">
                              <input
                                type="number"
                                min={0}
                                max={20}
                                step="0.5"
                                disabled={isAbsent}
                                value={detail?.classTestRaw ?? ''}
                                data-portal-nav={`ct::${rowIndex}`}
                                onKeyDown={e => handlePortalGridKeyDown(e, rowIndex, 'ct', totalRows)}
                                onChange={e => handleWeightedFieldChange(stu, 'classTestRaw', e.target.value)}
                                placeholder="0-20"
                                className="w-16 px-1.5 py-1 text-center font-mono tabular-nums rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40"
                              />
                              <div className="text-[10px] font-mono tabular-nums text-stone-400 mt-0.5">
                                {isAbsent ? '-' : weightedCalc.classTest10.toFixed(1)}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-center">
                              <input
                                type="number"
                                min={0}
                                max={5}
                                step="0.5"
                                disabled={isAbsent}
                                value={detail?.attendanceMark ?? ''}
                                data-portal-nav={`att::${rowIndex}`}
                                onKeyDown={e => handlePortalGridKeyDown(e, rowIndex, 'att', totalRows)}
                                onChange={e => handleWeightedFieldChange(stu, 'attendanceMark', e.target.value)}
                                placeholder="0-5"
                                className="w-14 px-1.5 py-1 text-center font-mono tabular-nums rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40"
                              />
                            </td>
                            <td className="px-2 py-2 text-right font-mono font-bold tabular-nums text-stone-900 dark:text-white">
                              {isAbsent ? 'AB' : entered ? computed.obtained.toFixed(1) : '—'}
                            </td>
                          </>
                        ) : hasSubComponentBreakdown && activeSubject ? (
                          <>
                            {activeSubject.theoryFull !== undefined && (
                              <td className="px-2 py-2 text-center">
                                <input
                                  type="number"
                                  min={0}
                                  max={activeSubject.theoryFull}
                                  step="0.5"
                                  disabled={isAbsent}
                                  value={detail?.theory ?? ''}
                                  data-portal-nav={`th::${rowIndex}`}
                                  onKeyDown={e => handlePortalGridKeyDown(e, rowIndex, 'th', totalRows)}
                                  onChange={e => handleDirectMarkChange(stu, 'theory', e.target.value)}
                                  className="w-16 px-1.5 py-1 text-center font-mono tabular-nums rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40"
                                />
                              </td>
                            )}
                            {activeSubject.mcqFull !== undefined && (
                              <td className="px-2 py-2 text-center">
                                <input
                                  type="number"
                                  min={0}
                                  max={activeSubject.mcqFull}
                                  step="0.5"
                                  disabled={isAbsent}
                                  value={detail?.mcq ?? ''}
                                  data-portal-nav={`mcq::${rowIndex}`}
                                  onKeyDown={e => handlePortalGridKeyDown(e, rowIndex, 'mcq', totalRows)}
                                  onChange={e => handleDirectMarkChange(stu, 'mcq', e.target.value)}
                                  className="w-16 px-1.5 py-1 text-center font-mono tabular-nums rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40"
                                />
                              </td>
                            )}
                            {activeSubject.practicalFull !== undefined && (
                              <td className="px-2 py-2 text-center">
                                <input
                                  type="number"
                                  min={0}
                                  max={activeSubject.practicalFull}
                                  step="0.5"
                                  disabled={isAbsent}
                                  value={detail?.practical ?? ''}
                                  data-portal-nav={`pr::${rowIndex}`}
                                  onKeyDown={e => handlePortalGridKeyDown(e, rowIndex, 'pr', totalRows)}
                                  onChange={e => handleDirectMarkChange(stu, 'practical', e.target.value)}
                                  className="w-16 px-1.5 py-1 text-center font-mono tabular-nums rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40"
                                />
                              </td>
                            )}
                            <td className="px-2 py-2 text-right font-mono font-bold tabular-nums text-stone-900 dark:text-white">
                              {isAbsent ? 'AB' : entered ? computed.obtained : '—'}
                            </td>
                          </>
                        ) : (
                          <td className="px-3 py-2 text-center">
                            <input
                              type="number"
                              min={0}
                              max={activeSubject?.fullMarks ?? 100}
                              step="0.5"
                              disabled={isAbsent}
                              value={detail?.total ?? ''}
                              data-portal-nav={`tot::${rowIndex}`}
                              onKeyDown={e => handlePortalGridKeyDown(e, rowIndex, 'tot', totalRows)}
                              onChange={e => handleDirectMarkChange(stu, 'total', e.target.value)}
                              placeholder={`0-${activeSubject?.fullMarks ?? 100}`}
                              className="w-24 px-2 py-1 text-center font-mono tabular-nums rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40"
                            />
                          </td>
                        )}

                        {/* Absent Toggle */}
                        <td className="px-2 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => handleToggleAbsent(stu)}
                            className={`px-2 py-1 rounded text-[11px] font-bold transition-colors ${
                              isAbsent
                                ? 'bg-rose-600 text-white'
                                : 'bg-stone-100 dark:bg-slate-800 text-stone-600 dark:text-slate-300 hover:bg-stone-200 dark:hover:bg-slate-700'
                            }`}
                          >
                            AB
                          </button>
                        </td>

                        {/* GPA */}
                        <td className="px-2 py-2 text-right font-mono tabular-nums text-stone-700 dark:text-slate-200">
                          {entered ? computed.gpa.toFixed(2) : '—'}
                        </td>

                        {/* Explicit Grade & Pass/Fail Text */}
                        <td className="px-2 py-2 text-center font-semibold">
                          {!entered ? (
                            <span className="text-stone-400 dark:text-slate-500">
                              {tr(lang, 'বাকি', 'Pending')}
                            </span>
                          ) : isAbsent ? (
                            <span className="text-rose-600 dark:text-rose-400">
                              {tr(lang, 'অনুপস্থিত', 'Absent')}
                            </span>
                          ) : computed.passed ? (
                            <span className="text-emerald-700 dark:text-emerald-400 tabular-nums">
                              {computed.letter} · {tr(lang, 'পাস', 'Pass')}
                            </span>
                          ) : (
                            <span className="text-rose-600 dark:text-rose-400 tabular-nums">
                              {computed.letter} · {tr(lang, 'ফেল', 'Fail')}
                            </span>
                          )}
                        </td>

                        {/* Inline Note */}
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            value={current?.comments || ''}
                            onChange={e => handleCommentChange(stu, e.target.value)}
                            placeholder={tr(lang, 'মন্তব্য...', 'Note...')}
                            className="w-full px-2 py-1 text-[11px] rounded border border-stone-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900"
                          />
                        </td>

                        {/* Row Action / State */}
                        <td className="px-2 py-2 text-right whitespace-nowrap">
                          {isModified ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  const draft = draftMarks[entryId];
                                  if (draft) void handleSaveEntries([draft]);
                                }}
                                title={tr(lang, 'এই সারি সংরক্ষণ করুন', 'Save this row')}
                                className="px-2 py-1 rounded bg-[#145343] hover:bg-[#0f3f33] text-white text-[11px] font-bold inline-flex items-center gap-1"
                              >
                                <Check className="w-3 h-3" />
                                <span>{tr(lang, 'সেভ', 'Save')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDiscardRow(entryId)}
                                title={tr(lang, 'পূর্বাবস্থায় ফিরুন', 'Undo row')}
                                className="p-1 rounded text-stone-500 hover:bg-stone-200 dark:hover:bg-slate-700"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : entered ? (
                            <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>{tr(lang, 'সংরক্ষিত', 'Saved')}</span>
                            </span>
                          ) : (
                            <span className="text-[11px] text-stone-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Keyboard Navigation Hint Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-slate-400 pt-1">
            <span>
              {tr(
                lang,
                'টিপস: Enter বা ↑ / ↓ তীর চেপে পরের শিক্ষার্থীতে যান · Ctrl+S চেপে দ্রুত সংরক্ষণ করুন',
                'Tip: Press Enter or ↑ / ↓ arrows to move across students · Press Ctrl+S to save changes'
              )}
            </span>
            {dirtyCount > 0 && (
              <span className="text-amber-700 dark:text-amber-400 font-semibold flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" />
                {tr(
                  lang,
                  `${formatNum(dirtyCount, lang)} জন শিক্ষার্থীর নম্বর এখনো সেভ করা হয়নি`,
                  `${dirtyCount} modified row(s) pending save`
                )}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Quick Exam Creation Modal */}
      {quickExamOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={e => void handleCreateQuickExam(e)}
            className="w-full max-w-md rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-stone-900 dark:text-white">
                {tr(lang, `${effectiveClassName} — দ্রুত পরীক্ষা তৈরি`, `Quick Create Exam — ${effectiveClassName}`)}
              </h3>
              <button
                type="button"
                onClick={() => setQuickExamOpen(false)}
                className="p-1 rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                  {tr(lang, 'পরীক্ষার ধরন', 'Exam Type')}
                </label>
                <select
                  value={quickExamType}
                  onChange={e => {
                    const nextType = e.target.value as ExamType;
                    setQuickExamType(nextType);
                    setQuickExamName(`${nextType} Examination ${academicYear}`);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {QUICK_EXAM_TYPES.map(t => (
                    <option key={t.value} value={t.value}>
                      {lang === 'bn' ? t.labelBn : t.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-stone-700 dark:text-slate-300 mb-1">
                  {tr(lang, 'পরীক্ষার নাম', 'Exam Title')}
                </label>
                <input
                  type="text"
                  required
                  value={quickExamName}
                  onChange={e => setQuickExamName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>

              <label className="flex items-start gap-2 p-2.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-stone-50/70 dark:bg-slate-900/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={quickExamAllClasses}
                  onChange={e => setQuickExamAllClasses(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-bold text-stone-900 dark:text-white block">
                    {tr(lang, 'সকল শ্রেণির জন্য তৈরি করুন (Play থেকে Class 10)', 'Create for All Classes (Play to Class 10)')}
                  </span>
                  <span className="text-[11px] text-stone-500 dark:text-slate-400">
                    {quickExamAllClasses
                      ? tr(lang, 'Play থেকে Class 10 পর্যন্ত প্রতিটি শ্রেণির নিজস্ব বিষয়সহ তৈরি হবে।', 'Creates exams for every class Play–Ten with their routine subjects.')
                      : tr(lang, `শুধুমাত্র ${effectiveClassName}-এর জন্য তৈরি হবে।`, `Creates only for ${effectiveClassName}.`)}
                  </span>
                </span>
              </label>

              <div className="p-3 rounded-lg bg-stone-50 dark:bg-slate-900/70 border border-stone-200 dark:border-slate-800 text-[11px] text-stone-600 dark:text-slate-300">
                {tr(
                  lang,
                  `রুটিন থেকে বিষয়সমূহ স্বয়ংক্রিয়ভাবে যুক্ত হবে (${isWeightedTermExam({ examType: quickExamType }) ? '৬৫/২০/১০/৫ ওয়েটেড ফরম্যাট' : 'স্ট্যান্ডার্ড ফরম্যাট'})।`,
                  `Subjects load automatically from routine (${isWeightedTermExam({ examType: quickExamType }) ? 'Weighted 65/20/10/5 format' : 'Standard marks format'}).`
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setQuickExamOpen(false)}
                className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-semibold"
              >
                {tr(lang, 'বাতিল', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={creatingExam}
                className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white text-xs font-bold disabled:opacity-50"
              >
                {creatingExam
                  ? tr(lang, 'তৈরি হচ্ছে...', 'Creating...')
                  : tr(lang, 'পরীক্ষা তৈরি করুন', 'Create Exam')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Teacher Cloud Authorization Modal */}
      {accessModalOpen && cloudCanEdit && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-5 space-y-4 shadow-xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-stone-900 dark:text-white">
                  {tr(lang, 'শিক্ষকদের ক্লাউড মার্ক এন্ট্রি অ্যাক্সেস', 'Teacher Cloud Mark-Entry Access')}
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-slate-400">
                  {tr(
                    lang,
                    'অনুমোদিত শিক্ষকেরা তাদের ভেরিফায়েড ইমেইল দিয়ে সাইন ইন করে ক্লাউডে নম্বর সেভ করতে পারবেন।',
                    'Authorized teachers can sign in with their verified email to save and sync marks to the cloud.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAccessModalOpen(false)}
                className="p-1 rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={e => void handleAddApprovedTeacher(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <input
                type="email"
                required
                value={newTeacherEmail}
                onChange={e => setNewTeacherEmail(e.target.value)}
                placeholder={tr(lang, 'শিক্ষকের ইমেইল', 'Teacher Email')}
                className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <input
                type="text"
                required
                value={newTeacherName}
                onChange={e => setNewTeacherName(e.target.value)}
                placeholder={tr(lang, 'শিক্ষকের নাম', 'Teacher Name')}
                className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <select
                value={newTeacherRoutineId}
                onChange={e => {
                  const id = e.target.value;
                  setNewTeacherRoutineId(id);
                  const found = routineState.teachers.find(t => t.id === id);
                  if (found) {
                    if (!newTeacherName) setNewTeacherName(found.name);
                    if (!newTeacherEmail && found.email) setNewTeacherEmail(found.email);
                  }
                }}
                className="px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="">{tr(lang, 'রুটিন প্রোফাইল (ঐচ্ছিক)', 'Link Teacher (Optional)')}</option>
                {routineState.teachers.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={savingTeacherAccess}
                className="sm:col-span-3 px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold disabled:opacity-50"
              >
                {savingTeacherAccess
                  ? tr(lang, 'অনুমোদন দেওয়া হচ্ছে...', 'Granting Access...')
                  : tr(lang, '+ শিক্ষকের ক্লাউড অ্যাক্সেস যুক্ত করুন', '+ Authorize Teacher Email')}
              </button>
            </form>

            <div className="divide-y divide-stone-100 dark:divide-slate-800 border border-stone-200 dark:border-slate-800 rounded-xl">
              {approvedTeachers.length === 0 ? (
                <div className="p-4 text-center text-xs text-stone-500">
                  {tr(lang, 'এখনো কোনো শিক্ষক অনুমোদিত হননি।', 'No teachers authorized yet.')}
                </div>
              ) : (
                approvedTeachers.map(tDoc => (
                  <div key={tDoc.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-stone-900 dark:text-white truncate">{tDoc.name}</div>
                      <div className="text-[11px] text-stone-500 dark:text-slate-400 truncate">
                        {tDoc.email} · {tDoc.status === 'active' ? tr(lang, 'সক্রিয়', 'Active') : tr(lang, 'স্থগিত', 'Paused')}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleApprovedTeacherStatus(tDoc)}
                        className="px-2.5 py-1 rounded border border-stone-200 dark:border-slate-700 font-semibold hover:bg-stone-50 dark:hover:bg-slate-800"
                      >
                        {tDoc.status === 'active' ? tr(lang, 'স্থগিত', 'Pause') : tr(lang, 'চালু', 'Activate')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveApprovedTeacher(tDoc.email)}
                        className="p-1.5 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        aria-label="Remove teacher access"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
