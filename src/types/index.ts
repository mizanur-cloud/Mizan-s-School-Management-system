/**
 * Core type definitions for Smart School Routine Management System
 */

export type DayOfWeek = 'Sunday' | 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday';

export interface PeriodTiming {
  periodIndex: number; // 1-based (1, 2, 3...)
  label: string;       // e.g., "1st Period", "2nd Period", "4th Period (টিফিন বিরতি)"
  startTime: string;   // e.g., "08:30 AM"
  endTime: string;     // e.g., "09:15 AM"
  isBreak?: boolean;   // if true, it's a break / tiffin
  isLocked?: boolean;  // strictly locked: no class can be scheduled here
}

export interface Subject {
  id: string;
  name: string;
  code: string;
  color: string;       // Hex or Tailwind color token for visually distinguishing subjects
  isElective?: boolean;
  fixedPeriodIndices?: number[]; // Global default fixed/allowed period indices (e.g. [1] or [5, 6])
}

export interface TeacherClassAssignment {
  classId: string;
  sectionId?: string; // specific section or empty for all
  subjectId?: string; // specific subject
}

export interface Teacher {
  id: string;
  name: string;
  initials: string;
  email?: string;
  phone?: string;
  designation: string; // e.g. "Senior Teacher", "Head of Dept", "Coordinator"
  subjectIds: string[]; // subjects qualified to teach
  assignedClassSections?: TeacherClassAssignment[]; // classes & sections this teacher teaches
  maxConsecutivePeriods: number; // default 2
  maxDailyPeriods: number;       // default 4
  maxWorkingDays?: number;       // default 5 working days per week
  maxWeeklyPeriods?: number;     // default 24 (Regular + Proxy combined weekly limit)
  unavailableSlots?: { day: DayOfWeek; periodIndex: number }[];
  unavailablePeriods?: number[]; // Period indices blocked across ALL working days (e.g. [1, 7])
  isBlockTeacher?: boolean;      // dedicated block teacher for Play / Nursery (no other classes or proxies)
  isCoordinator?: boolean;       // coordinator (no proxy classes allowed)
  noProxy?: boolean;             // explicitly exempted from proxy classes (e.g. Moazzem Sir)
}

export interface SectionSubjectConfig {
  periodsPerWeek?: number;
  assignedTeacherId?: string; // '' = explicitly unassigned ("Any"); string = section-specific teacher; undefined = unconfigured
  fixedPeriodIndices?: number[]; // Section-specific fixed/allowed period indices ([] = explicitly any period)
}

export interface Section {
  id: string;
  name: string; // 'A', 'B', 'C', 'D' or 'মর্নিং শিফট (Morning Shift)', 'ডে শিফট (Day Shift)'
  roomNumber?: string;
  classTeacherId?: string; // Assigned Class Teacher (শ্রেণি শিক্ষক) for this section/shift
  extendedDay?: DayOfWeek; // Optional custom extended day for this section
  disableSeventhPeriod?: boolean; // If true, Period 7 is completely OFF (dismissed) for this section
  selectedSubjectIds?: string[]; // Section-wise selected subjects (undefined = all class subjects active)
  subjectConfigs?: Record<string, SectionSubjectConfig>; // Section-wise independent quota & teacher config per subjectId
}

export interface SubjectRequirement {
  subjectId: string;
  periodsPerWeek: number;
  assignedTeacherId?: string; // default/template preferred teacher for this subject
  fixedPeriodIndices?: number[]; // Class-level fixed/allowed period indices ([] = any period)
}

export interface SchoolClass {
  id: string;
  name: string; // "Play", "Nursery", "KG", "Class 1", ... "Class 10"
  numericGrade: number; // -2 (Play), -1 (Nursery), 0 (KG), 1 to 10
  sections: Section[];
  subjectRequirements: SubjectRequirement[]; // weekly requirements
  isJuniorClass?: boolean; // if true (Play, Nursery, KG), uses block teachers
  usesShifts?: boolean; // if true (Play, Nursery), sections are Morning Shift and Day Shift
  maxPeriods?: number; // max periods (e.g. 4 periods for Play-Class 2, 6 for 3-5, 7 for 9-10)
  blockTeacherIds?: string[]; // 2 block teachers who take all classes/subjects
  extendedDay?: DayOfWeek; // for Class 6-8: 1 day in week running up to period 7 (default Thursday)
  sectionExtendedDays?: Record<string, DayOfWeek>; // per-section extended days mapping (sectionId -> DayOfWeek)
  disableSeventhPeriod?: boolean; // If true, Period 7 is completely OFF (dismissed) for the whole class
}

export interface TimetableEntry {
  id: string;
  classId: string;
  sectionId: string;
  day: DayOfWeek;
  periodIndex: number;
  subjectId: string;
  teacherId: string;
  room?: string;
}

export interface ReligionScheduleSettings {
  hinduRoom: string; // Combined Hindu classroom, default '307'
  maxConcurrentSections: number; // Max sections sharing same religion period, default 3
  combinedHinduTeacherId?: string; // Primary teacher for combined Room 307 sessions (e.g. Tapash Kumar Das)
  combinedSlots?: { day: DayOfWeek; periodIndex: number }[]; // Optional pinned combined religion slots
}

export interface SchoolSettings {
  schoolName: string;
  schoolAddress: string;
  schoolEiin?: string;
  schoolCode?: string;
  academicYear: string;
  principalName: string;
  workingDays: DayOfWeek[];
  periodTimings: PeriodTiming[];
  religionSchedule?: ReligionScheduleSettings;
  defaultMaxDailyPeriods?: number;
  defaultMaxWorkingDays?: number;
}

export type ConflictType =
  | 'teacher_double_booking'
  | 'class_double_booking'
  | 'room_conflict'
  | 'wrong_teacher_assignment'
  | 'religion_rule_violation'
  | 'max_consecutive_exceeded'
  | 'teacher_unavailable'
  | 'subject_fixed_period'
  | 'unselected_subject'
  | 'teacher_limit_exceeded'
  | 'teacher_working_days_exceeded'
  | 'consecutive_pattern_exceeded';

export interface RoutineSnapshot {
  id: string;
  createdAt: string;
  label: string;
  entryCount: number;
  state: {
    classes: SchoolClass[];
    teachers: Teacher[];
    subjects: Subject[];
    settings: SchoolSettings;
    entries: TimetableEntry[];
  };
}

export interface RoutineConflict {
  id: string;
  type: ConflictType;
  severity: 'error' | 'warning';
  day: DayOfWeek;
  periodIndex: number;
  title: string;
  description: string;
  entryIds: string[];
  teacherId?: string;
  classId?: string;
  sectionId?: string;
}

// Proxy Assignment Logs & Daily Absent Tracking
export type ProxyLogStatus = 'assigned' | 'completed' | 'cancelled';

export interface ProxyLogEntry {
  id: string;
  date: string; // YYYY-MM-DD
  day: DayOfWeek;
  periodIndex: number;
  periodLabel: string;
  periodTime: string;
  classId: string;
  className: string;
  sectionId: string;
  sectionName: string;
  subjectId: string;
  subjectName: string;
  subjectColor?: string;
  absentTeacherId: string;
  absentTeacherName: string;
  proxyTeacherId: string;
  proxyTeacherName: string;
  assignedByEmail: string;
  assignedByName: string;
  assignedByRole: 'super_admin' | 'admin';
  status: ProxyLogStatus;
  room?: string;
  matchType?: 'same_subject' | 'same_department' | 'free_teacher' | 'manual';
  matchReason?: string;
  overriddenWarning?: string;
  createdAt: any;
  updatedAt: any;
}

export interface DailyAbsenceRecord {
  id: string; // YYYY-MM-DD
  date: string; // YYYY-MM-DD
  day: DayOfWeek;
  absentTeacherIds: string[];
  updatedAt: any;
  updatedByEmail: string;
  updatedByName: string;
}

// Annual Class-wise Subject Tracker & Lesson Plan Documents
export interface AnnualTopicItem {
  id: string;
  classNumber: number; // 1, 2, 3...
  date?: string;       // Optional YYYY-MM-DD
  topic: string;       // Topic taught / to be taught on that day
  isCompleted: boolean;
  notes?: string;
}

export interface LessonPlanFileMeta {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  uploadedAtIso: string;
  uploadedByName: string;
}

export interface AnnualSubjectPlan {
  id: string; // plan_${safeYear}_${classId}_${subjectId}
  academicYear: string;
  classId: string;
  subjectId: string;
  totalClassesPlanned: number;
  completedClasses: number;
  topics: AnnualTopicItem[];
  fileRefs: LessonPlanFileMeta[];
  updatedAt: any;
  updatedByUid: string;
  updatedByName: string;
}

export interface LessonPlanFileDoc {
  id: string;
  planId: string;
  classId: string;
  subjectId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  dataBase64: string;
  uploadedAt: any;
  uploadedByUid: string;
  uploadedByName: string;
}

export type LessonPlanStatus = 'Completed' | 'Ongoing' | 'Upcoming';

export interface LessonPlanEntry {
  id: string;
  academicYear: string;
  className: string; // Play to Class 10
  subject: string;
  monthOrTerm: string;
  sortOrder: number;
  chapterTitle: string;
  topics: string;
  activities: string;
  plannedClasses: number;
  status: LessonPlanStatus;
  resourceUrl?: string;
  updatedAt: any;
  updatedByUid: string;
  updatedByName: string;
}

export type CalendarTrackColor =
  | 'blue'
  | 'olive'
  | 'red'
  | 'yellow'
  | 'purple'
  | 'green'
  | 'lavender'
  | 'neutral';

export interface AcademicCalendarDayOverride {
  label?: string;
  color?: CalendarTrackColor;
  secondaryLabel?: string;
  secondaryColor?: CalendarTrackColor;
  dateCellRed?: boolean;
}

export interface AcademicCalendarDoc {
  id: string; // e.g. '2026'
  academicYear: string;
  institutionTitle: string;
  offDates: string[]; // Selected YYYY-MM-DD off days excluded from lesson plan scheduling
  customOverrides: Record<string, AcademicCalendarDayOverride>;
  updatedAt: any;
  updatedByUid: string;
  updatedByName: string;
}

// 3-Tier Role-Based Access Control (RBAC) & Audit Trail
export type UserRole = 'super_admin' | 'admin' | 'viewer';
export type AdminStatus = 'active' | 'paused' | 'blocked';

export interface AdminAccount {
  id: string;
  email: string;
  name: string;
  designation?: string;
  role: 'admin';
  status: AdminStatus;
  statusReason?: string;
  uid?: string;
  createdAt: any;
  updatedAt: any;
  createdByEmail: string;
  lastLoginAt?: any;
}

export type AuditActionType =
  | 'routine_update'
  | 'routine_generate'
  | 'routine_autofix'
  | 'routine_import'
  | 'routine_reset'
  | 'class_update'
  | 'teacher_update'
  | 'subject_update'
  | 'settings_update'
  | 'annual_plan_update'
  | 'lesson_plan_update'
  | 'academic_calendar_update'
  | 'proxy_assigned'
  | 'proxy_updated'
  | 'proxy_deleted'
  | 'admin_added'
  | 'admin_paused'
  | 'admin_blocked'
  | 'admin_activated'
  | 'admin_removed'
  | 'mark_entry_teacher_update'
  | 'exam_config_update'
  | 'exam_marks_saved';

export interface AuditLogEntry {
  id: string;
  action: AuditActionType;
  targetSummary: string;
  actorEmail: string;
  actorName: string;
  actorRole: 'super_admin' | 'admin';
  timestamp: any;
}

export type ThemeMood = 'night' | 'icon' | 'classic';
