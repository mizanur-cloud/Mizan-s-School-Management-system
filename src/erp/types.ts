/**
 * Complete TypeScript Domain Models for Bilingual Offline-First School ERP
 */

export type ErpLanguage = 'bn' | 'en';

export type ErpModuleId =
  | 'dashboard'
  | 'smart-management'
  | 'students'
  | 'staff'
  | 'attendance'
  | 'qr-scanner'
  | 'ocr-scanner'
  | 'face-scanner'
  | 'exams'
  | 'mark-entry'
  | 'results'
  | 'result-designer'
  | 'class-routine'
  | 'live-routine'
  | 'exam-routine'
  | 'seat-plan'
  | 'admit-card'
  | 'id-card'
  | 'fees'
  | 'certificates'
  | 'homework'
  | 'learning-tracker'
  | 'admission-register'
  | 'scholarship-register'
  | 'notices'
  | 'reports'
  | 'document-center'
  | 'control-panel'
  | 'security-audit'
  | 'settings'
  | 'backup';

export type ErpUserRole = 'admin' | 'teacher' | 'accountant' | 'exam_controller';

export interface ImageTransform {
  scale: number;     // 0.5 to 2.0
  offsetX: number;   // -50 to 50 px
  offsetY: number;   // -50 to 50 px
  opacity: number;   // 0.05 to 1.0
  borderRadius?: number;
}

export interface SchoolProfile {
  id: 'primary';
  nameBn: string;
  nameEn: string;
  addressBn: string;
  addressEn: string;
  eiin: string;
  schoolCode: string;
  phone: string;
  email: string;
  website: string;
  principalNameBn: string;
  principalNameEn: string;
  establishedYear: string;
  educationBoard?: string;
  mediumVersion?: 'Bangla' | 'English Version' | 'Both';
  shiftMode?: 'Single Shift' | 'Morning & Day Shift';
  mpoCode?: string;
  logoDataUrl?: string;
  signatureDataUrl?: string;
  sealDataUrl?: string;
  watermarkDataUrl?: string;
  logoTransform?: ImageTransform;
  signatureTransform?: ImageTransform;
  sealTransform?: ImageTransform;
  watermarkTransform?: ImageTransform;
  updatedAt: string;
}

export type StudentStatus = 'Active' | 'Transferred' | 'Graduated' | 'Inactive';

export interface AcademicHistoryItem {
  academicYear: string;
  className: string;
  sectionName: string;
  rollNumber: string;
  promotedAt: string;
  remarks?: string;
}

export interface StudentRecord {
  id: string;
  studentId: string;
  admissionNo: string;
  nameBn: string;
  nameEn: string;
  fatherName: string;
  motherName: string;
  guardianName: string;
  guardianPhone: string;
  guardianRelation: string;
  dob: string;
  gender: 'Male' | 'Female' | 'Other';
  bloodGroup?: string;
  presentAddress: string;
  permanentAddress: string;
  className: string;
  sectionName: string;
  rollNumber: string;
  academicYear: string;
  admissionDate: string;
  previousSchool?: string;
  photoDataUrl?: string;
  photoFileName?: string;
  guardianPhotoDataUrl?: string;
  status: StudentStatus;
  registrationNo?: string;
  birthRegNo?: string;
  religion?: 'Islam' | 'Hinduism' | 'Christianity' | 'Buddhism' | 'Other';
  shift?: 'Morning' | 'Day' | 'Full Day';
  version?: 'Bangla' | 'English Version';
  group?: 'General' | 'Science' | 'Business Studies' | 'Humanities';
  academicHistory?: AcademicHistoryItem[];
  qrToken?: string;
  qrTokenVersion?: number;
  qrTokenStatus?: 'active' | 'revoked';
  qrTokenGeneratedAt?: string;
  qrTokenRevokedAt?: string;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  updatedBy?: string;
}

export interface StaffRecord {
  id: string;
  employeeId: string;
  name: string;
  nameBn?: string;
  photoDataUrl?: string;
  designation: string;
  department: string;
  subject: string;
  mobile: string;
  email?: string;
  joiningDate: string;
  address: string;
  qualification: string;
  employmentStatus: 'Active' | 'On Leave' | 'Resigned';
  basicSalary: number;
  linkedTeacherId?: string;
  createdAt: string;
  updatedAt: string;
}

export type AttendanceStatus = 'Present' | 'Absent' | 'Late' | 'Leave';

export interface StudentAttendanceRecord {
  id: string; // `${date}__${className}__${sectionName}`
  date: string; // YYYY-MM-DD
  className: string;
  sectionName: string;
  academicYear: string;
  records: Record<string, AttendanceStatus>; // student.id -> status
  markedBy: string;
  updatedAt: string;
}

export interface TeacherAttendanceRecord {
  id: string; // YYYY-MM-DD
  date: string;
  records: Record<string, AttendanceStatus>; // staff.id -> status
  markedBy: string;
  updatedAt: string;
}

export type QrAttendanceSessionType =
  | 'Morning Assembly'
  | 'Daily Roll Call'
  | 'Period-wise Class'
  | 'Afternoon Session';

export type QrAttendanceMode = 'daily' | 'period_wise';
export type DuplicateScanBehavior = 'reject' | 'info_only';

export type OcrEnginePreference = 'hybrid' | 'gemini_vision' | 'tesseract_local';

export interface QrAttendanceSettings {
  id: 'primary';
  openingTime: string; // HH:mm e.g. '07:30'
  lateCutoffTime: string; // HH:mm e.g. '08:15'
  closingTime: string; // HH:mm e.g. '16:30'
  enforceTimeWindow: boolean;
  duplicateScanBehavior: DuplicateScanBehavior;
  attendanceMode: QrAttendanceMode;
  scannerAllowedRoles: ErpUserRole[];
  qrRegenAllowedRoles: ErpUserRole[];
  correctionAllowedRoles: ErpUserRole[];
  ocrConfidenceThreshold?: number; // 50-98, default 75
  ocrCooldownMs?: number; // 1000-15000, default 3000
  ocrRequireConfirmation?: boolean;
  ocrEnginePreference?: OcrEnginePreference;
  scanAudioChimeEnabled?: boolean;
  updatedAt: string;
  updatedBy?: string;
}

export interface QrAttendanceSessionRecord {
  id: string; // sessionKey
  sessionKey: string;
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: QrAttendanceSessionType;
  periodIndex?: number;
  status: 'open' | 'closed';
  openedBy: string;
  openedAt: string;
  closedBy?: string;
  closedAt?: string;
}

export interface QrAttendanceLogRecord {
  id: string;
  sessionKey: string;
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: QrAttendanceSessionType;
  periodIndex?: number;
  studentDbId: string;
  studentId: string;
  rollNumber: string;
  studentNameEn: string;
  studentNameBn: string;
  photoDataUrl?: string;
  status: AttendanceStatus;
  scanTime: string; // HH:mm:ss Asia/Dhaka
  scannedAtIso: string;
  tokenVersion: number;
  operatorUsername: string;
  operatorRole: ErpUserRole;
  deviceInfo: string;
  syncStatus: 'synced' | 'pending' | 'failed';
  captureMethod?: 'qr' | 'ocr' | 'face' | 'manual';
  ocrConfidence?: number;
  ocrEngine?: 'gemini_vision' | 'tesseract_local' | 'hybrid' | 'manual';
  correctionReason?: string;
  correctedBy?: string;
  correctedAt?: string;
}

export interface OcrOfflineQueueItem {
  id: string;
  recognizedStudentId: string;
  confidence: number;
  ocrEngine: 'gemini_vision' | 'tesseract_local' | 'hybrid' | 'manual';
  sessionKey: string;
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: QrAttendanceSessionType;
  periodIndex?: number;
  scannedAtIso: string;
  scanTimeLocal: string;
  deviceId: string;
  operatorUsername: string;
  operatorRole: ErpUserRole;
  status: 'pending' | 'synced' | 'conflict' | 'failed';
  errorMessage?: string;
  retryCount: number;
  createdAt: string;
}

export interface StudentLeaveRecord {
  id: string;
  studentDbId: string;
  studentId: string;
  studentName: string;
  className: string;
  sectionName: string;
  leaveType: 'Medical' | 'Personal' | 'Family' | 'Other';
  startDate: string;
  endDate: string;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  approvedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface QrOfflineQueueItem {
  id: string;
  rawPayload: string;
  sessionKey: string;
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: QrAttendanceSessionType;
  periodIndex?: number;
  scannedAtIso: string;
  scanTimeLocal: string;
  deviceId: string;
  operatorUsername: string;
  operatorRole: ErpUserRole;
  status: 'pending' | 'synced' | 'conflict' | 'failed';
  errorMessage?: string;
  retryCount: number;
  createdAt: string;
}

export interface LeaveRequestRecord {
  id: string;
  staffId: string;
  staffName: string;
  leaveType: 'Casual' | 'Medical' | 'Earned' | 'Other';
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  approvedBy?: string;
  createdAt: string;
}

export interface SalaryRecord {
  id: string;
  staffId: string;
  staffName: string;
  employeeId: string;
  month: string; // YYYY-MM
  basicSalary: number;
  allowances: number;
  deductions: number;
  netSalary: number;
  status: 'Paid' | 'Pending';
  paidDate?: string;
  receiptNo: string;
  paidBy?: string;
}

export type ExamType =
  | 'Annual'
  | 'Half-Yearly'
  | 'First Term'
  | 'Second Term'
  | 'Pre-Test'
  | 'Test Exam'
  | 'Model Test'
  | 'Class Test'
  | 'Evaluation Test'
  | 'Scholarship'
  | 'Custom';

export interface ExamSubjectConfig {
  id: string;
  subjectName: string;
  subjectNameBn?: string;
  fullMarks: number;
  passMarks: number;
  theoryFull?: number;
  theoryPass?: number;
  practicalFull?: number;
  practicalPass?: number;
  mcqFull?: number;
  mcqPass?: number;
  isOptional?: boolean;
  combineGroup?: string;
  /** Used strictly by Half-Yearly & Annual exams: 'main' uses 65% TF + 20 MT + 10 CT + 5 Att; 'evaluation' uses single direct marks with GP/Grade/Status */
  subjectCategory?: 'main' | 'evaluation';
}

export interface ExamRecord {
  id: string;
  name: string;
  nameBn: string;
  examType: ExamType;
  academicYear: string;
  className: string;
  sectionName: string; // 'All' or specific section
  startDate: string;
  publishDate: string;
  subjects: ExamSubjectConfig[];
  gradingRuleId: string;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SubjectMarkDetail {
  theory?: number;
  practical?: number;
  mcq?: number;
  total: number;
  isAbsent?: boolean;
  /** Weighted Half-Yearly & Annual components */
  termFinalRaw?: number; // out of 100
  termFinal65?: number; // TF * 0.65
  monthlyTestRaw?: number; // out of 30
  monthlyTest20?: number; // (MT / 30) * 20
  classTestRaw?: number; // out of 20
  classTest10?: number; // (CT / 20) * 10
  attendanceMark?: number; // out of 5
}

export interface StudentMarkEntry {
  id: string; // `${examId}__${studentId}`
  examId: string;
  studentId: string;
  className: string;
  sectionName: string;
  subjectMarks: Record<string, SubjectMarkDetail>; // examSubjectId -> detail
  workingDays?: number;
  presentDays?: number;
  comments?: string;
  remarks?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface GradeBand {
  minPercent: number;
  maxPercent: number;
  letter: string;
  gpa: number;
  remarks?: string;
}

export interface ImportedExcelFormulaMeta {
  fileName: string;
  sheetName: string;
  detectedFormulas: { cell: string; columnHeader: string; formula: string; sampleValue: string }[];
  unparsedCells: { cell: string; columnHeader: string; formula: string; reason: string }[];
  columnMappings: Record<string, string>;
  optionalSubjectName?: string;
  matchPercentage: number;
  sampleComparisons: {
    studentName: string;
    excelTotal: string;
    softwareTotal: number;
    excelGpa: string;
    softwareGpa: number;
    excelGrade: string;
    softwareGrade: string;
    isMatch: boolean;
  }[];
  analyzedAt: string;
}

export interface GradingRuleConfig {
  id: string;
  name: string;
  isDefault: boolean;
  isApproved: boolean;
  sourceType: 'builtin' | 'excel_import';
  scale: GradeBand[];
  passRule: 'all_subjects' | 'aggregate';
  optionalSubjectBonusThreshold: number; // default 2.0 (Bangladesh board standard: GPA - 2.0)
  roundingMode: 'round' | 'ceil' | 'floor' | 'none';
  absentPolicy: 'zero_fail' | 'exclude';
  importedFormulaMeta?: ImportedExcelFormulaMeta;
  createdAt: string;
  updatedAt: string;
}

export interface DesignerElement {
  id: string;
  kind:
    | 'school_header'
    | 'exam_title'
    | 'student_photo'
    | 'student_info'
    | 'marks_table'
    | 'gpa_summary'
    | 'merit_position'
    | 'teacher_comments'
    | 'principal_signature'
    | 'class_teacher_signature'
    | 'admit_details'
    | 'admit_instructions'
    | 'qr_code'
    | 'id_front_info'
    | 'id_back_info'
    | 'custom_text'
    | 'logo';
  label: string;
  x: number; // percentage 0..100
  y: number; // percentage 0..100
  width: number; // percentage 5..100
  height: number; // percentage 4..100
  fontSize: number; // px
  fontWeight: 'normal' | 'bold';
  align: 'left' | 'center' | 'right';
  color: string;
  visible: boolean;
  customText?: string;
}

export interface DesignTemplateRecord {
  id: string;
  type: 'result_card' | 'admit_card' | 'id_card';
  name: string;
  pageSize: 'A4_PORTRAIT' | 'A4_LANDSCAPE' | 'TWO_PAGE' | 'ID_CR80' | 'CUSTOM';
  widthMm: number;
  heightMm: number;
  fontFamily: 'academic' | 'sutonny' | 'serif';
  borderStyle: 'classic' | 'double' | 'minimal' | 'none';
  borderColor: string;
  backgroundColor: string;
  backgroundDataUrl?: string;
  watermarkDataUrl?: string;
  watermarkOpacity: number;
  elements: DesignerElement[];
  isDefault: boolean;
  updatedAt: string;
}

export interface ExamRoutineEntry {
  id: string;
  date: string; // YYYY-MM-DD
  startTime: string; // e.g. "10:00 AM"
  endTime: string; // e.g. "01:00 PM"
  durationMinutes: number;
  className: string;
  subjectName: string;
  room: string;
}

export interface ExamRoutineRecord {
  id: string;
  examId: string;
  examName: string;
  academicYear: string;
  entries: ExamRoutineEntry[];
  updatedAt: string;
}

export interface ExamRoomConfig {
  id: string;
  roomName: string;
  benches: number;
  studentsPerBench: number;
  totalCapacity: number;
}

export interface SeatAllocationItem {
  roomId: string;
  roomName: string;
  benchNumber: number;
  seatPosition: number; // 1..studentsPerBench
  studentId: string;
  studentName: string;
  className: string;
  sectionName: string;
  rollNumber: string;
}

export interface SeatPlanRecord {
  id: string;
  examId: string;
  examName: string;
  academicYear: string;
  mixClasses: boolean;
  selectedClasses: string[];
  rooms: ExamRoomConfig[];
  allocations: SeatAllocationItem[];
  updatedAt: string;
}

export interface FeeCategoryRecord {
  id: string;
  name: string;
  nameBn: string;
  type: 'Admission' | 'Monthly' | 'Exam' | 'Session' | 'Development' | 'Custom';
  defaultAmount: number;
  classAmounts: Record<string, number>;
  isMonthly: boolean;
}

export interface FeePaymentItem {
  categoryId: string;
  categoryName: string;
  amount: number;
}

export interface FeePaymentRecord {
  id: string;
  receiptNo: string;
  studentId: string;
  studentName: string;
  admissionNo: string;
  className: string;
  sectionName: string;
  rollNumber: string;
  academicYear: string;
  paymentDate: string;
  monthLabel: string;
  items: FeePaymentItem[];
  subtotal: number;
  discount: number;
  scholarshipDeduction: number;
  totalPayable: number;
  totalPaid: number;
  dueAmount: number;
  paymentMethod: 'Cash' | 'bKash' | 'Nagad' | 'Rocket' | 'Bank' | 'Mobile Banking';
  notes?: string;
  collectedBy: string;
  createdAt: string;
}

export type CertificateType =
  | 'Testimonial'
  | 'TC'
  | 'Character'
  | 'Study'
  | 'Appreciation'
  | 'Custom';

export interface CertificateRecord {
  id: string;
  certificateNo: string;
  type: CertificateType;
  studentId: string;
  studentName: string;
  className: string;
  sectionName: string;
  rollNumber: string;
  issueDate: string;
  customTitle?: string;
  customBody: string;
  issuedBy: string;
  createdAt: string;
}

export interface HomeworkRecord {
  id: string;
  date: string;
  dueDate: string;
  className: string;
  sectionName: string;
  subjectName: string;
  teacherName: string;
  title: string;
  description: string;
  createdAt: string;
}

export interface LearningIndicatorRecord {
  id: string;
  className: string;
  subjectName: string;
  title: string;
  titleBn: string;
  description: string;
}

export type LearningGrade = 'A' | 'B' | 'C' | 'D';

export interface LearningEvaluationRecord {
  id: string; // `${academicYear}__${term}__${studentId}__${indicatorId}`
  academicYear: string;
  term: string;
  studentId: string;
  className: string;
  sectionName: string;
  indicatorId: string;
  grade: LearningGrade;
  remarks?: string;
  evaluatedBy: string;
  updatedAt: string;
}

export interface ScholarshipRecord {
  id: string;
  academicYear: string;
  studentId: string;
  studentName: string;
  className: string;
  sectionName: string;
  rollNumber: string;
  attendancePercent: number;
  examPercent: number;
  gpa: number;
  eligible: boolean;
  scholarshipName: string;
  amount: number;
  status: 'Approved' | 'Pending' | 'Disbursed';
  minAttendanceRule: number;
  updatedAt: string;
}

export interface NoticeRecord {
  id: string;
  title: string;
  titleBn: string;
  content: string;
  category: 'General' | 'Exam' | 'Holiday' | 'Fee' | 'Urgent';
  targetAudience: 'All' | 'Teachers' | 'Students & Guardians';
  publishDate: string;
  isPinned: boolean;
  createdBy: string;
  createdAt: string;
}

export interface ErpUserAccount {
  id: string;
  username: string;
  fullName: string;
  role: ErpUserRole;
  passwordHash: string;
  salt: string;
  isActive: boolean;
  createdAt: string;
  lastLoginAt?: string;
}

export interface ErpAuditLog {
  id: string;
  timestamp: string;
  actorUsername: string;
  actorRole: ErpUserRole | 'system';
  action: 'create' | 'update' | 'delete' | 'import' | 'export' | 'login' | 'backup' | 'restore' | 'approve';
  module: string;
  targetId?: string;
  summary: string;
}

export interface ErpGlobalSettings {
  id: 'primary';
  language: ErpLanguage;
  academicYear: string;
  minScholarshipAttendance: number;
  backupReminderDays: number;
  lastBackupAt?: string;
  defaultPageSize: 'A4' | 'Letter';
  defaultFont: 'academic' | 'sutonny' | 'serif';
  activeResultTemplateId?: string;
  activeAdmitTemplateId?: string;
  activeIdTemplateId?: string;
}

export type FacePersonCategory = 'Student' | 'Teacher' | 'Staff';
export type BiometricEnrollmentStatus =
  | 'enrolled'
  | 'pending_consent'
  | 'opted_out'
  | 'withdrawn'
  | 'not_enrolled';

export interface FaceEnrollmentSummary {
  key: string;
  category: FacePersonCategory;
  personDbId: string;
  personId: string;
  status: BiometricEnrollmentStatus;
  guardianConsentGranted: boolean;
  guardianConsentBy?: string;
  guardianConsentAt?: string;
  nonBiometricAlternative: 'qr' | 'manual' | 'none';
  anglesCount: number;
  qualityScore: number;
  enrolledAt?: string;
  retentionExpiresAt?: string;
}

export interface FaceAttendanceRecord {
  id: string;
  sessionKey: string;
  date: string;
  academicYear: string;
  category: FacePersonCategory;
  personDbId: string;
  personId: string;
  nameEn: string;
  nameBn?: string;
  className?: string;
  sectionName?: string;
  rollNumber?: string;
  designation?: string;
  department?: string;
  photoDataUrl?: string;
  status: AttendanceStatus;
  captureMethod: 'face' | 'manual';
  checkInTime: string;
  checkInAtIso: string;
  checkOutTime?: string;
  checkOutAtIso?: string;
  confidencePct?: number;
  distance?: number;
  livenessPassed: boolean;
  livenessScore?: number;
  spoofRiskScore?: number;
  detectMs?: number;
  matchMs?: number;
  totalMs?: number;
  operatorUsername: string;
  operatorRole: ErpUserRole;
  deviceInfo: string;
  correctedBy?: string;
  correctedAt?: string;
  correctionReason?: string;
}

export interface FaceFailureLogEntry {
  id: string;
  timestamp: string;
  date: string;
  categoryHint?: FacePersonCategory | 'Auto';
  reason: string;
  message: string;
  confidencePct?: number;
  distance?: number;
  livenessScore?: number;
  spoofRiskScore?: number;
  brightnessScore?: number;
  facesCount?: number;
  deviceInfo: string;
  actor: string;
}

export interface FaceBiometricAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  role: string;
  action: string;
  category?: FacePersonCategory;
  personDbId?: string;
  personId?: string;
  summary: string;
  deviceInfo?: string;
}

export interface FaceSystemSettings {
  id: 'primary';
  euclideanThreshold: number;
  minDistinctMargin: number;
  requireLiveness: boolean;
  minLivenessScore: number;
  maxSpoofRiskScore: number;
  retentionDays: number;
  cooldownMs: number;
  allowAutoCheckOut: boolean;
  updatedAt: string;
  updatedBy?: string;
}

