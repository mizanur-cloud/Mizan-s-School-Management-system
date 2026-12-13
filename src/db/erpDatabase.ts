import Dexie, { type Table } from 'dexie';
import {
  CertificateRecord,
  DesignTemplateRecord,
  ErpAuditLog,
  ErpGlobalSettings,
  ErpUserAccount,
  ExamRecord,
  ExamRoutineRecord,
  FeeCategoryRecord,
  FeePaymentRecord,
  GradingRuleConfig,
  HomeworkRecord,
  LearningEvaluationRecord,
  LearningIndicatorRecord,
  LeaveRequestRecord,
  NoticeRecord,
  OcrOfflineQueueItem,
  QrAttendanceLogRecord,
  QrAttendanceSessionRecord,
  QrAttendanceSettings,
  QrOfflineQueueItem,
  SalaryRecord,
  ScholarshipRecord,
  SchoolProfile,
  SeatPlanRecord,
  StaffRecord,
  StudentAttendanceRecord,
  StudentLeaveRecord,
  StudentMarkEntry,
  StudentRecord,
  TeacherAttendanceRecord,
} from '../erp/types';
import { INITIAL_SETTINGS, INITIAL_SUBJECTS, INITIAL_TEACHERS } from '../data/initialData';
import { generateSecureQrToken } from '../utils/qrTokenGenerator';

export class SchoolErpDatabase extends Dexie {
  schoolProfile!: Table<SchoolProfile, string>;
  students!: Table<StudentRecord, string>;
  staff!: Table<StaffRecord, string>;
  studentAttendance!: Table<StudentAttendanceRecord, string>;
  teacherAttendance!: Table<TeacherAttendanceRecord, string>;
  leaveRequests!: Table<LeaveRequestRecord, string>;
  salaryRecords!: Table<SalaryRecord, string>;
  exams!: Table<ExamRecord, string>;
  marks!: Table<StudentMarkEntry, string>;
  gradingRules!: Table<GradingRuleConfig, string>;
  designTemplates!: Table<DesignTemplateRecord, string>;
  examRoutines!: Table<ExamRoutineRecord, string>;
  seatPlans!: Table<SeatPlanRecord, string>;
  feeCategories!: Table<FeeCategoryRecord, string>;
  feePayments!: Table<FeePaymentRecord, string>;
  certificates!: Table<CertificateRecord, string>;
  homeworks!: Table<HomeworkRecord, string>;
  learningIndicators!: Table<LearningIndicatorRecord, string>;
  learningEvaluations!: Table<LearningEvaluationRecord, string>;
  scholarships!: Table<ScholarshipRecord, string>;
  notices!: Table<NoticeRecord, string>;
  erpUsers!: Table<ErpUserAccount, string>;
  erpAuditLogs!: Table<ErpAuditLog, string>;
  erpSettings!: Table<ErpGlobalSettings, string>;
  qrAttendanceSettings!: Table<QrAttendanceSettings, string>;
  qrAttendanceSessions!: Table<QrAttendanceSessionRecord, string>;
  qrAttendanceLogs!: Table<QrAttendanceLogRecord, string>;
  studentLeaves!: Table<StudentLeaveRecord, string>;
  qrOfflineQueue!: Table<QrOfflineQueueItem, string>;
  ocrOfflineQueue!: Table<OcrOfflineQueueItem, string>;

  constructor() {
    super('IDSC_School_ERP_DB');
    this.version(1).stores({
      schoolProfile: 'id',
      students: 'id, studentId, admissionNo, className, sectionName, rollNumber, academicYear, status',
      staff: 'id, employeeId, department, designation, employmentStatus, linkedTeacherId',
      studentAttendance: 'id, date, className, sectionName, academicYear',
      teacherAttendance: 'id, date',
      leaveRequests: 'id, staffId, status, startDate',
      salaryRecords: 'id, staffId, month, status, receiptNo',
      exams: 'id, academicYear, className, examType, startDate',
      marks: 'id, examId, studentId, className, sectionName',
      gradingRules: 'id, isDefault, sourceType',
      designTemplates: 'id, type, isDefault',
      examRoutines: 'id, examId, academicYear',
      seatPlans: 'id, examId, academicYear',
      feeCategories: 'id, type',
      feePayments: 'id, receiptNo, studentId, className, paymentDate, academicYear',
      certificates: 'id, certificateNo, type, studentId, issueDate',
      homeworks: 'id, date, className, sectionName, subjectName',
      learningIndicators: 'id, className, subjectName',
      learningEvaluations: 'id, academicYear, term, studentId, className, indicatorId',
      scholarships: 'id, academicYear, studentId, className, status',
      notices: 'id, category, publishDate, isPinned',
      erpUsers: 'id, username, role, isActive',
      erpAuditLogs: 'id, timestamp, module, actorUsername',
      erpSettings: 'id',
    });

    this.version(2).stores({
      schoolProfile: 'id',
      students: 'id, studentId, admissionNo, className, sectionName, rollNumber, academicYear, status, qrToken',
      staff: 'id, employeeId, department, designation, employmentStatus, linkedTeacherId',
      studentAttendance: 'id, date, className, sectionName, academicYear',
      teacherAttendance: 'id, date',
      leaveRequests: 'id, staffId, status, startDate',
      salaryRecords: 'id, staffId, month, status, receiptNo',
      exams: 'id, academicYear, className, examType, startDate',
      marks: 'id, examId, studentId, className, sectionName',
      gradingRules: 'id, isDefault, sourceType',
      designTemplates: 'id, type, isDefault',
      examRoutines: 'id, examId, academicYear',
      seatPlans: 'id, examId, academicYear',
      feeCategories: 'id, type',
      feePayments: 'id, receiptNo, studentId, className, paymentDate, academicYear',
      certificates: 'id, certificateNo, type, studentId, issueDate',
      homeworks: 'id, date, className, sectionName, subjectName',
      learningIndicators: 'id, className, subjectName',
      learningEvaluations: 'id, academicYear, term, studentId, className, indicatorId',
      scholarships: 'id, academicYear, studentId, className, status',
      notices: 'id, category, publishDate, isPinned',
      erpUsers: 'id, username, role, isActive',
      erpAuditLogs: 'id, timestamp, module, actorUsername',
      erpSettings: 'id',
      qrAttendanceSettings: 'id',
      qrAttendanceSessions: 'id, sessionKey, date, academicYear, className, sectionName, status',
      qrAttendanceLogs: 'id, &[sessionKey+studentDbId], sessionKey, date, academicYear, className, sectionName, studentDbId, studentId, syncStatus',
      studentLeaves: 'id, studentDbId, studentId, className, sectionName, startDate, endDate, status',
      qrOfflineQueue: 'id, sessionKey, date, status, createdAt',
    });

    this.version(3).stores({
      schoolProfile: 'id',
      students: 'id, studentId, admissionNo, className, sectionName, rollNumber, academicYear, status, qrToken',
      staff: 'id, employeeId, department, designation, employmentStatus, linkedTeacherId',
      studentAttendance: 'id, date, className, sectionName, academicYear',
      teacherAttendance: 'id, date',
      leaveRequests: 'id, staffId, status, startDate',
      salaryRecords: 'id, staffId, month, status, receiptNo',
      exams: 'id, academicYear, className, examType, startDate',
      marks: 'id, examId, studentId, className, sectionName',
      gradingRules: 'id, isDefault, sourceType',
      designTemplates: 'id, type, isDefault',
      examRoutines: 'id, examId, academicYear',
      seatPlans: 'id, examId, academicYear',
      feeCategories: 'id, type',
      feePayments: 'id, receiptNo, studentId, className, paymentDate, academicYear',
      certificates: 'id, certificateNo, type, studentId, issueDate',
      homeworks: 'id, date, className, sectionName, subjectName',
      learningIndicators: 'id, className, subjectName',
      learningEvaluations: 'id, academicYear, term, studentId, className, indicatorId',
      scholarships: 'id, academicYear, studentId, className, status',
      notices: 'id, category, publishDate, isPinned',
      erpUsers: 'id, username, role, isActive',
      erpAuditLogs: 'id, timestamp, module, actorUsername',
      erpSettings: 'id',
      qrAttendanceSettings: 'id',
      qrAttendanceSessions: 'id, sessionKey, date, academicYear, className, sectionName, status',
      qrAttendanceLogs: 'id, &[sessionKey+studentDbId], sessionKey, date, academicYear, className, sectionName, studentDbId, studentId, syncStatus',
      studentLeaves: 'id, studentDbId, studentId, className, sectionName, startDate, endDate, status',
      qrOfflineQueue: 'id, sessionKey, date, status, createdAt',
      ocrOfflineQueue: 'id, sessionKey, date, status, createdAt',
    });
  }
}

export const DEFAULT_QR_ATTENDANCE_SETTINGS: QrAttendanceSettings = {
  id: 'primary',
  openingTime: '07:00',
  lateCutoffTime: '08:15',
  closingTime: '17:00',
  enforceTimeWindow: false,
  duplicateScanBehavior: 'reject',
  attendanceMode: 'daily',
  scannerAllowedRoles: ['admin', 'teacher'],
  qrRegenAllowedRoles: ['admin'],
  correctionAllowedRoles: ['admin', 'teacher'],
  ocrConfidenceThreshold: 75,
  ocrCooldownMs: 3000,
  ocrRequireConfirmation: false,
  ocrEnginePreference: 'hybrid',
  scanAudioChimeEnabled: true,
  updatedAt: new Date().toISOString(),
};

export const erpDb = new SchoolErpDatabase();

export const DEFAULT_BANGLADESH_GRADING_RULE: GradingRuleConfig = {
  id: 'rule-bd-standard',
  name: 'Bangladesh National Board Standard (GPA 5.0)',
  isDefault: true,
  isApproved: true,
  sourceType: 'builtin',
  passRule: 'all_subjects',
  optionalSubjectBonusThreshold: 2.0,
  roundingMode: 'round',
  absentPolicy: 'zero_fail',
  scale: [
    { minPercent: 80, maxPercent: 100, letter: 'A+', gpa: 5.0, remarks: 'Outstanding' },
    { minPercent: 70, maxPercent: 79.99, letter: 'A', gpa: 4.0, remarks: 'Excellent' },
    { minPercent: 60, maxPercent: 69.99, letter: 'A-', gpa: 3.5, remarks: 'Very Good' },
    { minPercent: 50, maxPercent: 59.99, letter: 'B', gpa: 3.0, remarks: 'Good' },
    { minPercent: 40, maxPercent: 49.99, letter: 'C', gpa: 2.0, remarks: 'Satisfactory' },
    { minPercent: 33, maxPercent: 39.99, letter: 'D', gpa: 1.0, remarks: 'Pass' },
    { minPercent: 0, maxPercent: 32.99, letter: 'F', gpa: 0.0, remarks: 'Fail' },
  ],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

export const DEFAULT_RESULT_TEMPLATE: DesignTemplateRecord = {
  id: 'tpl-result-classic',
  type: 'result_card',
  name: 'Classic Academic Transcript (A4 Portrait)',
  pageSize: 'A4_PORTRAIT',
  widthMm: 210,
  heightMm: 297,
  fontFamily: 'academic',
  borderStyle: 'double',
  borderColor: '#145343',
  backgroundColor: '#ffffff',
  watermarkOpacity: 0.08,
  isDefault: true,
  updatedAt: new Date().toISOString(),
  elements: [
    { id: 'el-logo', kind: 'logo', label: 'School Logo', x: 6, y: 4, width: 12, height: 10, fontSize: 12, fontWeight: 'bold', align: 'center', color: '#145343', visible: true },
    { id: 'el-header', kind: 'school_header', label: 'School Header', x: 20, y: 4, width: 64, height: 10, fontSize: 18, fontWeight: 'bold', align: 'center', color: '#145343', visible: true },
    { id: 'el-photo', kind: 'student_photo', label: 'Student Photo', x: 84, y: 4, width: 11, height: 11, fontSize: 10, fontWeight: 'normal', align: 'center', color: '#334155', visible: true },
    { id: 'el-exam', kind: 'exam_title', label: 'Examination Name', x: 15, y: 15, width: 70, height: 5, fontSize: 14, fontWeight: 'bold', align: 'center', color: '#0f172a', visible: true },
    { id: 'el-info', kind: 'student_info', label: 'Student Details', x: 6, y: 21, width: 88, height: 12, fontSize: 11, fontWeight: 'normal', align: 'left', color: '#1e293b', visible: true },
    { id: 'el-marks', kind: 'marks_table', label: 'Subject-wise Marks Table', x: 6, y: 35, width: 88, height: 38, fontSize: 11, fontWeight: 'normal', align: 'left', color: '#0f172a', visible: true },
    { id: 'el-gpa', kind: 'gpa_summary', label: 'Grade & GPA Summary', x: 6, y: 75, width: 52, height: 8, fontSize: 12, fontWeight: 'bold', align: 'left', color: '#145343', visible: true },
    { id: 'el-merit', kind: 'merit_position', label: 'Merit Position', x: 60, y: 75, width: 34, height: 8, fontSize: 12, fontWeight: 'bold', align: 'center', color: '#0f172a', visible: true },
    { id: 'el-comments', kind: 'teacher_comments', label: 'Teacher Comments', x: 6, y: 84, width: 88, height: 6, fontSize: 11, fontWeight: 'normal', align: 'left', color: '#334155', visible: true },
    { id: 'el-ct-sig', kind: 'class_teacher_signature', label: 'Class Teacher Signature', x: 8, y: 92, width: 28, height: 6, fontSize: 10, fontWeight: 'bold', align: 'center', color: '#0f172a', visible: true },
    { id: 'el-pr-sig', kind: 'principal_signature', label: 'Principal Signature', x: 64, y: 92, width: 28, height: 6, fontSize: 10, fontWeight: 'bold', align: 'center', color: '#0f172a', visible: true },
  ],
};

export const DEFAULT_ADMIT_TEMPLATE: DesignTemplateRecord = {
  id: 'tpl-admit-2up',
  type: 'admit_card',
  name: 'Standard Examination Admit Card (2 per A4)',
  pageSize: 'A4_PORTRAIT',
  widthMm: 190,
  heightMm: 132,
  fontFamily: 'academic',
  borderStyle: 'double',
  borderColor: '#145343',
  backgroundColor: '#ffffff',
  watermarkOpacity: 0.08,
  isDefault: true,
  updatedAt: new Date().toISOString(),
  elements: [
    { id: 'ad-logo', kind: 'logo', label: 'School Logo', x: 4, y: 5, width: 12, height: 18, fontSize: 10, fontWeight: 'bold', align: 'center', color: '#145343', visible: true },
    { id: 'ad-hdr', kind: 'school_header', label: 'School Header', x: 18, y: 5, width: 64, height: 18, fontSize: 15, fontWeight: 'bold', align: 'center', color: '#145343', visible: true },
    { id: 'ad-photo', kind: 'student_photo', label: 'Student Photo', x: 84, y: 5, width: 12, height: 22, fontSize: 10, fontWeight: 'normal', align: 'center', color: '#334155', visible: true },
    { id: 'ad-exam', kind: 'exam_title', label: 'ADMIT CARD / প্রবেশপত্র', x: 18, y: 24, width: 64, height: 9, fontSize: 13, fontWeight: 'bold', align: 'center', color: '#0f172a', visible: true },
    { id: 'ad-details', kind: 'admit_details', label: 'Student & Roll Details', x: 4, y: 35, width: 92, height: 32, fontSize: 11, fontWeight: 'normal', align: 'left', color: '#1e293b', visible: true },
    { id: 'ad-inst', kind: 'admit_instructions', label: 'Exam Instructions', x: 4, y: 69, width: 64, height: 20, fontSize: 9, fontWeight: 'normal', align: 'left', color: '#475569', visible: true },
    { id: 'ad-sig', kind: 'principal_signature', label: 'Principal / Controller Signature', x: 70, y: 74, width: 26, height: 16, fontSize: 10, fontWeight: 'bold', align: 'center', color: '#0f172a', visible: true },
  ],
};

export const DEFAULT_ID_TEMPLATE: DesignTemplateRecord = {
  id: 'tpl-id-cr80',
  type: 'id_card',
  name: 'Standard CR80 Portrait ID Card',
  pageSize: 'ID_CR80',
  widthMm: 54,
  heightMm: 86,
  fontFamily: 'academic',
  borderStyle: 'classic',
  borderColor: '#145343',
  backgroundColor: '#ffffff',
  watermarkOpacity: 0.06,
  isDefault: true,
  updatedAt: new Date().toISOString(),
  elements: [
    { id: 'id-hdr', kind: 'school_header', label: 'School Header', x: 6, y: 4, width: 88, height: 18, fontSize: 10, fontWeight: 'bold', align: 'center', color: '#145343', visible: true },
    { id: 'id-photo', kind: 'student_photo', label: 'Photo', x: 30, y: 24, width: 40, height: 28, fontSize: 9, fontWeight: 'normal', align: 'center', color: '#334155', visible: true },
    { id: 'id-front', kind: 'id_front_info', label: 'ID Front Details', x: 6, y: 54, width: 88, height: 32, fontSize: 9, fontWeight: 'normal', align: 'center', color: '#0f172a', visible: true },
    { id: 'id-qr', kind: 'qr_code', label: 'QR Verification', x: 35, y: 86, width: 30, height: 12, fontSize: 8, fontWeight: 'normal', align: 'center', color: '#0f172a', visible: true },
  ],
};

const DEFAULT_FEE_CATEGORIES: FeeCategoryRecord[] = [
  { id: 'fee-adm', name: 'Admission Fee', nameBn: 'ভর্তি ফি', type: 'Admission', defaultAmount: 2000, classAmounts: {}, isMonthly: false },
  { id: 'fee-mon', name: 'Monthly Tuition Fee', nameBn: 'মাসিক বেতন', type: 'Monthly', defaultAmount: 800, classAmounts: {}, isMonthly: true },
  { id: 'fee-exm', name: 'Examination Fee', nameBn: 'পরীক্ষার ফি', type: 'Exam', defaultAmount: 500, classAmounts: {}, isMonthly: false },
  { id: 'fee-ses', name: 'Session Fee', nameBn: 'সেশন চার্জ', type: 'Session', defaultAmount: 1200, classAmounts: {}, isMonthly: false },
  { id: 'fee-dev', name: 'Development Fee', nameBn: 'উন্নয়ন ফি', type: 'Development', defaultAmount: 500, classAmounts: {}, isMonthly: false },
];

export async function initializeErpDatabase(): Promise<void> {
  const now = new Date().toISOString();

  const existingProfile = await erpDb.schoolProfile.get('primary');
  if (!existingProfile) {
    await erpDb.schoolProfile.put({
      id: 'primary',
      nameBn: 'আইকন ড্রিমস স্কুল অ্যান্ড কলেজ, রংপুর',
      nameEn: INITIAL_SETTINGS.schoolName || 'ICON DREAMS SCHOOL AND COLLEGE, RANGPUR',
      addressBn: 'মেডিকেল পাকার মাথা, রংপুর',
      addressEn: INITIAL_SETTINGS.schoolAddress || 'Medical Pakar Matha,Rangpur',
      eiin: INITIAL_SETTINGS.schoolEiin || '140715',
      schoolCode: INITIAL_SETTINGS.schoolCode || '5333',
      phone: '',
      email: '',
      website: '',
      principalNameBn: INITIAL_SETTINGS.principalName || 'MD . ABDUL HYE BHUIYAN',
      principalNameEn: INITIAL_SETTINGS.principalName || 'MD . ABDUL HYE BHUIYAN',
      establishedYear: '2018',
      educationBoard: 'Dinajpur',
      mediumVersion: 'Both',
      shiftMode: 'Morning & Day Shift',
      mpoCode: '',
      logoDataUrl: '/assets/aistudio/logo_ad9fde5b.jpg',
      updatedAt: now,
    });
  } else {
    let profileSyncedV6 = false;
    try {
      profileSyncedV6 = localStorage.getItem('erp_profile_backup_v6_synced') === 'true';
    } catch {
      profileSyncedV6 = false;
    }
    if (!profileSyncedV6) {
      await erpDb.schoolProfile.update('primary', {
        nameEn: INITIAL_SETTINGS.schoolName || existingProfile.nameEn,
        addressEn: INITIAL_SETTINGS.schoolAddress || existingProfile.addressEn,
        addressBn:
          existingProfile.addressBn === 'ঢাকা, বাংলাদেশ'
            ? 'মেডিকেল পাকার মাথা, রংপুর'
            : existingProfile.addressBn,
        eiin: INITIAL_SETTINGS.schoolEiin || existingProfile.eiin || '140715',
        schoolCode: INITIAL_SETTINGS.schoolCode || existingProfile.schoolCode || '5333',
        principalNameEn: INITIAL_SETTINGS.principalName || existingProfile.principalNameEn,
        principalNameBn:
          !existingProfile.principalNameBn || existingProfile.principalNameBn === 'অধ্যক্ষ'
            ? INITIAL_SETTINGS.principalName || existingProfile.principalNameBn
            : existingProfile.principalNameBn,
        updatedAt: now,
      });
      try {
        localStorage.setItem('erp_profile_backup_v6_synced', 'true');
      } catch {
        // ignore storage errors
      }
    } else if (!existingProfile.eiin || !existingProfile.schoolCode) {
      await erpDb.schoolProfile.update('primary', {
        eiin: existingProfile.eiin || INITIAL_SETTINGS.schoolEiin || '140715',
        schoolCode: existingProfile.schoolCode || INITIAL_SETTINGS.schoolCode || '5333',
      });
    }
  }

  const existingSettings = await erpDb.erpSettings.get('primary');
  if (!existingSettings) {
    await erpDb.erpSettings.put({
      id: 'primary',
      language: 'bn',
      academicYear: INITIAL_SETTINGS.academicYear || '2026-2027',
      minScholarshipAttendance: 85,
      backupReminderDays: 7,
      defaultPageSize: 'A4',
      defaultFont: 'academic',
      activeResultTemplateId: DEFAULT_RESULT_TEMPLATE.id,
      activeAdmitTemplateId: DEFAULT_ADMIT_TEMPLATE.id,
      activeIdTemplateId: DEFAULT_ID_TEMPLATE.id,
    });
  } else {
    let settingsSyncedV6 = false;
    try {
      settingsSyncedV6 = localStorage.getItem('erp_settings_backup_v6_synced') === 'true';
    } catch {
      settingsSyncedV6 = false;
    }
    if (!settingsSyncedV6) {
      if (existingSettings.academicYear === '2026' && INITIAL_SETTINGS.academicYear) {
        await erpDb.erpSettings.update('primary', {
          academicYear: INITIAL_SETTINGS.academicYear,
        });
      }
      try {
        localStorage.setItem('erp_settings_backup_v6_synced', 'true');
      } catch {
        // ignore storage errors
      }
    }
  }

  const ruleCount = await erpDb.gradingRules.count();
  if (ruleCount === 0) {
    await erpDb.gradingRules.put(DEFAULT_BANGLADESH_GRADING_RULE);
  }

  const tplCount = await erpDb.designTemplates.count();
  if (tplCount === 0) {
    await erpDb.designTemplates.bulkPut([
      DEFAULT_RESULT_TEMPLATE,
      DEFAULT_ADMIT_TEMPLATE,
      DEFAULT_ID_TEMPLATE,
    ]);
  }

  const feeCatCount = await erpDb.feeCategories.count();
  if (feeCatCount === 0) {
    await erpDb.feeCategories.bulkPut(DEFAULT_FEE_CATEGORIES);
  }

  // Authoritatively sync teachers from Routine_Backup into ERP Staff Directory and remove deleted old teacher rows
  if (INITIAL_TEACHERS.length > 0) {
    const existingStaff = await erpDb.staff.toArray();
    const subjectNameMap = new Map(INITIAL_SUBJECTS.map(s => [s.id, s.name]));
    const authoritativeTeacherIds = new Set(INITIAL_TEACHERS.map(t => t.id));

    let staffSyncedV6 = false;
    try {
      staffSyncedV6 = localStorage.getItem('erp_staff_backup_v6_synced') === 'true';
    } catch {
      staffSyncedV6 = false;
    }

    if (!staffSyncedV6) {
      const staleIds = existingStaff
        .filter(s => {
          const linkedId = s.linkedTeacherId || (s.id.startsWith('stf-tch-') ? s.id.slice(4) : undefined);
          return Boolean(linkedId && !authoritativeTeacherIds.has(linkedId));
        })
        .map(s => s.id);

      if (staleIds.length > 0) {
        await erpDb.staff.bulkDelete(staleIds);
      }

      const byTeacherId = new Map<string, StaffRecord>();
      existingStaff.forEach(s => {
        if (s.linkedTeacherId) byTeacherId.set(s.linkedTeacherId, s);
        else if (s.id.startsWith('stf-tch-')) byTeacherId.set(s.id.slice(4), s);
      });

      const syncedStaff: StaffRecord[] = INITIAL_TEACHERS.map((t, idx) => {
        const prev = byTeacherId.get(t.id);
        const readableSubjects = t.subjectIds.map(sid => subjectNameMap.get(sid) || sid).join(', ');
        return {
          id: prev?.id || `stf-${t.id}`,
          employeeId: prev?.employeeId || `EMP-${String(idx + 101)}`,
          name: t.name,
          nameBn: t.name,
          photoDataUrl: prev?.photoDataUrl,
          designation: t.designation || prev?.designation || 'Assistant Teacher',
          department: t.isBlockTeacher ? 'Pre-Primary' : 'Academic',
          subject: readableSubjects,
          mobile: prev?.mobile || '',
          email: prev?.email || '',
          joiningDate: prev?.joiningDate || '2024-01-01',
          address: prev?.address || '',
          qualification: prev?.qualification || 'Honours / Masters',
          employmentStatus: prev?.employmentStatus || 'Active',
          basicSalary: prev?.basicSalary ?? 18000,
          linkedTeacherId: t.id,
          createdAt: prev?.createdAt || now,
          updatedAt: now,
        };
      });
      await erpDb.staff.bulkPut(syncedStaff);
      try {
        localStorage.setItem('erp_staff_backup_v6_synced', 'true');
      } catch {
        // ignore storage errors
      }
    } else {
      const existingLinkedIds = new Set(existingStaff.map(s => s.linkedTeacherId).filter(Boolean));
      const missingTeachers = INITIAL_TEACHERS.filter(t => !existingLinkedIds.has(t.id));
      if (missingTeachers.length > 0) {
        const startIndex = existingStaff.length;
        const seededStaff: StaffRecord[] = missingTeachers.map((t, idx) => ({
          id: `stf-${t.id}`,
          employeeId: `EMP-${String(startIndex + idx + 101)}`,
          name: t.name,
          nameBn: t.name,
          designation: t.designation || 'Assistant Teacher',
          department: t.isBlockTeacher ? 'Pre-Primary' : 'Academic',
          subject: t.subjectIds.map(sid => subjectNameMap.get(sid) || sid).join(', '),
          mobile: '',
          email: '',
          joiningDate: '2024-01-01',
          address: '',
          qualification: 'Honours / Masters',
          employmentStatus: 'Active',
          basicSalary: 18000,
          linkedTeacherId: t.id,
          createdAt: now,
          updatedAt: now,
        }));
        await erpDb.staff.bulkPut(seededStaff);
      }
    }
  }

  // Ensure default QR Attendance settings exist
  const existingQrSettings = await erpDb.qrAttendanceSettings.get('primary');
  if (!existingQrSettings) {
    await erpDb.qrAttendanceSettings.put({
      ...DEFAULT_QR_ATTENDANCE_SETTINGS,
      updatedAt: now,
    });
  }

  // Auto-generate cryptographically secure opaque QR tokens for all existing students without one
  const allStudents = await erpDb.students.toArray();
  const studentsNeedingToken = allStudents.filter(s => !s.qrToken);
  if (studentsNeedingToken.length > 0) {
    const updatedStudents = studentsNeedingToken.map(s => ({
      ...s,
      qrToken: generateSecureQrToken(),
      qrTokenVersion: s.qrTokenVersion || 1,
      qrTokenStatus: s.qrTokenStatus || ('active' as const),
      qrTokenGeneratedAt: s.qrTokenGeneratedAt || now,
    }));
    await erpDb.students.bulkPut(updatedStudents);
  }
}

export interface FullErpBackupPayload {
  schemaVersion: number;
  exportedAt: string;
  appName: string;
  indexedDb: {
    schoolProfile: SchoolProfile[];
    students: StudentRecord[];
    staff: StaffRecord[];
    studentAttendance: StudentAttendanceRecord[];
    teacherAttendance: TeacherAttendanceRecord[];
    leaveRequests: LeaveRequestRecord[];
    salaryRecords: SalaryRecord[];
    exams: ExamRecord[];
    marks: StudentMarkEntry[];
    gradingRules: GradingRuleConfig[];
    designTemplates: DesignTemplateRecord[];
    examRoutines: ExamRoutineRecord[];
    seatPlans: SeatPlanRecord[];
    feeCategories: FeeCategoryRecord[];
    feePayments: FeePaymentRecord[];
    certificates: CertificateRecord[];
    homeworks: HomeworkRecord[];
    learningIndicators: LearningIndicatorRecord[];
    learningEvaluations: LearningEvaluationRecord[];
    scholarships: ScholarshipRecord[];
    notices: NoticeRecord[];
    erpUsers: ErpUserAccount[];
    erpAuditLogs: ErpAuditLog[];
    erpSettings: ErpGlobalSettings[];
    qrAttendanceSettings?: QrAttendanceSettings[];
    qrAttendanceSessions?: QrAttendanceSessionRecord[];
    qrAttendanceLogs?: QrAttendanceLogRecord[];
    studentLeaves?: StudentLeaveRecord[];
    qrOfflineQueue?: QrOfflineQueueItem[];
    ocrOfflineQueue?: OcrOfflineQueueItem[];
  };
  routineLocalStorage: Record<string, string>;
}

export async function exportCompleteErpBackup(): Promise<FullErpBackupPayload> {
  const routineLocalStorage: Record<string, string> = {};
  const keys = [
    'school_routine_classes_v1',
    'school_routine_teachers_v1',
    'school_routine_subjects_v1',
    'school_routine_settings_v1',
    'school_routine_entries_v1',
    'school_routine_annual_plans_v1',
    'school_routine_lesson_plans_v1',
    'idsc_theme',
  ];
  keys.forEach(k => {
    const val = localStorage.getItem(k);
    if (val !== null) routineLocalStorage[k] = val;
  });

  const payload: FullErpBackupPayload = {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    appName: 'IDSC Smart School ERP',
    indexedDb: {
      schoolProfile: await erpDb.schoolProfile.toArray(),
      students: await erpDb.students.toArray(),
      staff: await erpDb.staff.toArray(),
      studentAttendance: await erpDb.studentAttendance.toArray(),
      teacherAttendance: await erpDb.teacherAttendance.toArray(),
      leaveRequests: await erpDb.leaveRequests.toArray(),
      salaryRecords: await erpDb.salaryRecords.toArray(),
      exams: await erpDb.exams.toArray(),
      marks: await erpDb.marks.toArray(),
      gradingRules: await erpDb.gradingRules.toArray(),
      designTemplates: await erpDb.designTemplates.toArray(),
      examRoutines: await erpDb.examRoutines.toArray(),
      seatPlans: await erpDb.seatPlans.toArray(),
      feeCategories: await erpDb.feeCategories.toArray(),
      feePayments: await erpDb.feePayments.toArray(),
      certificates: await erpDb.certificates.toArray(),
      homeworks: await erpDb.homeworks.toArray(),
      learningIndicators: await erpDb.learningIndicators.toArray(),
      learningEvaluations: await erpDb.learningEvaluations.toArray(),
      scholarships: await erpDb.scholarships.toArray(),
      notices: await erpDb.notices.toArray(),
      erpUsers: await erpDb.erpUsers.toArray(),
      erpAuditLogs: await erpDb.erpAuditLogs.toArray(),
      erpSettings: await erpDb.erpSettings.toArray(),
      qrAttendanceSettings: await erpDb.qrAttendanceSettings.toArray(),
      qrAttendanceSessions: await erpDb.qrAttendanceSessions.toArray(),
      qrAttendanceLogs: await erpDb.qrAttendanceLogs.toArray(),
      studentLeaves: await erpDb.studentLeaves.toArray(),
      qrOfflineQueue: await erpDb.qrOfflineQueue.toArray(),
      ocrOfflineQueue: await erpDb.ocrOfflineQueue.toArray(),
    },
    routineLocalStorage,
  };

  await erpDb.erpSettings.update('primary', { lastBackupAt: payload.exportedAt });
  return payload;
}

export async function restoreCompleteErpBackup(payload: FullErpBackupPayload): Promise<void> {
  if (!payload || typeof payload !== 'object' || !payload.indexedDb) {
    throw new Error('Invalid backup file format / ব্যাকআপ ফাইলটি সঠিক নয়');
  }

  const dbData = payload.indexedDb;
  await erpDb.transaction('rw', erpDb.tables, async () => {
    await Promise.all(erpDb.tables.map(table => table.clear()));
    if (dbData.schoolProfile?.length) await erpDb.schoolProfile.bulkPut(dbData.schoolProfile);
    if (dbData.students?.length) await erpDb.students.bulkPut(dbData.students);
    if (dbData.staff?.length) await erpDb.staff.bulkPut(dbData.staff);
    if (dbData.studentAttendance?.length) await erpDb.studentAttendance.bulkPut(dbData.studentAttendance);
    if (dbData.teacherAttendance?.length) await erpDb.teacherAttendance.bulkPut(dbData.teacherAttendance);
    if (dbData.leaveRequests?.length) await erpDb.leaveRequests.bulkPut(dbData.leaveRequests);
    if (dbData.salaryRecords?.length) await erpDb.salaryRecords.bulkPut(dbData.salaryRecords);
    if (dbData.exams?.length) await erpDb.exams.bulkPut(dbData.exams);
    if (dbData.marks?.length) await erpDb.marks.bulkPut(dbData.marks);
    if (dbData.gradingRules?.length) await erpDb.gradingRules.bulkPut(dbData.gradingRules);
    if (dbData.designTemplates?.length) await erpDb.designTemplates.bulkPut(dbData.designTemplates);
    if (dbData.examRoutines?.length) await erpDb.examRoutines.bulkPut(dbData.examRoutines);
    if (dbData.seatPlans?.length) await erpDb.seatPlans.bulkPut(dbData.seatPlans);
    if (dbData.feeCategories?.length) await erpDb.feeCategories.bulkPut(dbData.feeCategories);
    if (dbData.feePayments?.length) await erpDb.feePayments.bulkPut(dbData.feePayments);
    if (dbData.certificates?.length) await erpDb.certificates.bulkPut(dbData.certificates);
    if (dbData.homeworks?.length) await erpDb.homeworks.bulkPut(dbData.homeworks);
    if (dbData.learningIndicators?.length) await erpDb.learningIndicators.bulkPut(dbData.learningIndicators);
    if (dbData.learningEvaluations?.length) await erpDb.learningEvaluations.bulkPut(dbData.learningEvaluations);
    if (dbData.scholarships?.length) await erpDb.scholarships.bulkPut(dbData.scholarships);
    if (dbData.notices?.length) await erpDb.notices.bulkPut(dbData.notices);
    if (dbData.erpUsers?.length) await erpDb.erpUsers.bulkPut(dbData.erpUsers);
    if (dbData.erpAuditLogs?.length) await erpDb.erpAuditLogs.bulkPut(dbData.erpAuditLogs);
    if (dbData.erpSettings?.length) await erpDb.erpSettings.bulkPut(dbData.erpSettings);
    if (dbData.qrAttendanceSettings?.length) await erpDb.qrAttendanceSettings.bulkPut(dbData.qrAttendanceSettings);
    if (dbData.qrAttendanceSessions?.length) await erpDb.qrAttendanceSessions.bulkPut(dbData.qrAttendanceSessions);
    if (dbData.qrAttendanceLogs?.length) await erpDb.qrAttendanceLogs.bulkPut(dbData.qrAttendanceLogs);
    if (dbData.studentLeaves?.length) await erpDb.studentLeaves.bulkPut(dbData.studentLeaves);
    if (dbData.qrOfflineQueue?.length) await erpDb.qrOfflineQueue.bulkPut(dbData.qrOfflineQueue);
    if (dbData.ocrOfflineQueue?.length) await erpDb.ocrOfflineQueue.bulkPut(dbData.ocrOfflineQueue);
  });

  if (payload.routineLocalStorage) {
    Object.entries(payload.routineLocalStorage).forEach(([k, v]) => {
      if (typeof v === 'string') {
        localStorage.setItem(k, v);
      }
    });
  }

  await initializeErpDatabase();
}
