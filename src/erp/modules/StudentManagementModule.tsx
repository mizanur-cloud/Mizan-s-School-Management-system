import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  ArrowUpRight,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  Edit2,
  Eye,
  FileSpreadsheet,
  GraduationCap,
  ImagePlus,
  Images,
  LayoutGrid,
  List,
  Plus,
  QrCode,
  Redo2,
  ScanLine,
  Search,
  Trash2,
  Undo2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { recordErpAudit } from '../security';
import { exportRowsToCsv, exportRowsToExcel } from '../services/erpExportService';
import {
  autoMatchColumn,
  parseDocumentLocally,
  parseExcelBufferSheet,
  toAsciiDigits,
} from '../services/documentImportService';
import {
  matchPhotoFileNameToStudents,
  normalizeImportedDate,
  processStudentPhotoFile,
} from '../../utils/studentPhotoUtils';
import { StudentQrModal } from '../components/StudentQrModal';
import { generateSecureQrToken } from '../../utils/qrTokenGenerator';
import { deleteStudentsOnServer, syncStudentsToServer } from '../services/qrAttendanceClient';
import { ErpLanguage, ErpUserRole, SchoolProfile, StudentRecord, StudentStatus } from '../types';
import { SchoolClass } from '../../types';

interface StudentManagementModuleProps {
  lang: ErpLanguage;
  profile?: SchoolProfile | null;
  students: StudentRecord[];
  classes: SchoolClass[];
  academicYear: string;
  currentUser: { username: string; role: ErpUserRole };
  onChanged: () => void;
  onNotice: (msg: string) => void;
  onOpenSmartQrScanner?: () => void;
}

interface BulkPhotoQueueEntry {
  id: string;
  fileName: string;
  dataUrl: string;
  matchedStudentId: string;
  matchReason: string;
  confidence: 'exact' | 'roll' | 'name' | 'none';
}

interface ImportPreviewState {
  fileName: string;
  fileSize: number;
  excelBuffer: ArrayBuffer | null;
  sheetNames: string[];
  activeSheet: string;
  headers: string[];
  rows: Record<string, string>[];
  map: Record<string, string>;
  defaultClass: string;
  defaultSection: string;
  defaultYear: string;
  classOverrideMode: 'fallback' | 'override_all';
  duplicateMode: 'upsert' | 'skip_existing' | 'insert_all';
  attachedPhotos: Record<string, { fileName: string; dataUrl: string }>;
}

interface StudentHistorySnapshot {
  id: string;
  timestamp: string;
  labelBn: string;
  labelEn: string;
  beforeRecords: StudentRecord[];
  createdIds: string[];
  afterRecords: StudentRecord[];
  deletedIds: string[];
}

const STUDENT_HISTORY_STORAGE_KEY = 'idsc_student_undo_redo_v1';

function loadPersistedStudentHistory(): {
  undoStack: StudentHistorySnapshot[];
  redoStack: StudentHistorySnapshot[];
} {
  if (typeof window === 'undefined') return { undoStack: [], redoStack: [] };
  try {
    const raw = window.localStorage.getItem(STUDENT_HISTORY_STORAGE_KEY);
    if (!raw) return { undoStack: [], redoStack: [] };
    const parsed = JSON.parse(raw) as {
      undoStack?: StudentHistorySnapshot[];
      redoStack?: StudentHistorySnapshot[];
    };
    return {
      undoStack: Array.isArray(parsed.undoStack) ? parsed.undoStack.slice(-12) : [],
      redoStack: Array.isArray(parsed.redoStack) ? parsed.redoStack.slice(-12) : [],
    };
  } catch {
    return { undoStack: [], redoStack: [] };
  }
}

function persistStudentHistory(
  undoStack: StudentHistorySnapshot[],
  redoStack: StudentHistorySnapshot[]
) {
  if (typeof window === 'undefined') return;
  try {
    const payload = JSON.stringify({
      undoStack: undoStack.slice(-8),
      redoStack: redoStack.slice(-8),
    });
    window.localStorage.setItem(STUDENT_HISTORY_STORAGE_KEY, payload);
  } catch {
    // Quota fallback: strip heavy photoDataUrl blobs on oldest snapshots if needed
    try {
      const stripPhotos = (items: StudentHistorySnapshot[]) =>
        items.slice(-4).map(item => ({
          ...item,
          beforeRecords: item.beforeRecords.map(r => ({ ...r, photoDataUrl: undefined, guardianPhotoDataUrl: undefined })),
          afterRecords: item.afterRecords.map(r => ({ ...r, photoDataUrl: undefined, guardianPhotoDataUrl: undefined })),
        }));
      window.localStorage.setItem(
        STUDENT_HISTORY_STORAGE_KEY,
        JSON.stringify({ undoStack: stripPhotos(undoStack), redoStack: stripPhotos(redoStack) })
      );
    } catch {
      // Ignore if storage is disabled/full; in-memory stack still works
    }
  }
}

const IMPORT_FIELD_DEFS: Array<{ key: string; labelBn: string; labelEn: string; hints: string[] }> = [
  { key: 'studentId', labelBn: 'শিক্ষার্থী আইডি', labelEn: 'Student ID', hints: ['student id', 'studentid', 'stu id', 'id no', 'id', 'আইডি'] },
  { key: 'admissionNo', labelBn: 'ভর্তি নং', labelEn: 'Admission No', hints: ['admission no', 'admission', 'adm no', 'adm', 'ভর্তি'] },
  { key: 'registrationNo', labelBn: 'রেজিস্ট্রেশন নং', labelEn: 'Registration No', hints: ['registration', 'reg no', 'reg', 'রেজিস্ট্রেশন'] },
  { key: 'nameEn', labelBn: 'নাম (ইংরেজি) *', labelEn: 'Name (English) *', hints: ['name en', 'name (english)', 'english name', 'student name', 'name', 'full name'] },
  { key: 'nameBn', labelBn: 'নাম (বাংলা)', labelEn: 'Name (Bangla)', hints: ['name bn', 'name (bangla)', 'bangla name', 'শিক্ষার্থীর নাম', 'নাম'] },
  { key: 'className', labelBn: 'শ্রেণি', labelEn: 'Class', hints: ['class', 'class name', 'grade', 'sheet class', 'শ্রেণি', 'শ্রেণী'] },
  { key: 'sectionName', labelBn: 'সেকশন', labelEn: 'Section', hints: ['section', 'sec', 'শাখা', 'সেকশন'] },
  { key: 'rollNumber', labelBn: 'রোল নম্বর', labelEn: 'Roll Number', hints: ['roll', 'roll no', 'roll number', 'রোল'] },
  { key: 'shift', labelBn: 'শিফট', labelEn: 'Shift', hints: ['shift', 'শিফট'] },
  { key: 'version', labelBn: 'ভার্সন', labelEn: 'Version', hints: ['version', 'medium', 'ভার্সন', 'মাধ্যম'] },
  { key: 'group', labelBn: 'বিভাগ (Group)', labelEn: 'Group', hints: ['group', 'বিভাগ'] },
  { key: 'academicYear', labelBn: 'শিক্ষাবর্ষ', labelEn: 'Academic Year', hints: ['academic year', 'session', 'year', 'শিক্ষাবর্ষ'] },
  { key: 'fatherName', labelBn: 'পিতার নাম', labelEn: "Father's Name", hints: ['father name', 'father', 'পিতার নাম', 'পিতা'] },
  { key: 'motherName', labelBn: 'মাতার নাম', labelEn: "Mother's Name", hints: ['mother name', 'mother', 'মাতার নাম', 'মাতা'] },
  { key: 'guardianName', labelBn: 'অভিভাবকের নাম', labelEn: 'Guardian Name', hints: ['guardian name', 'guardian', 'অভিভাবক'] },
  { key: 'guardianPhone', labelBn: 'অভিভাবকের মোবাইল', labelEn: 'Guardian Phone', hints: ['guardian phone', 'mobile', 'phone', 'contact', 'মোবাইল', 'ফোন'] },
  { key: 'dob', labelBn: 'জন্ম তারিখ', labelEn: 'Date of Birth', hints: ['dob', 'date of birth', 'birth date', 'জন্ম তারিখ'] },
  { key: 'gender', labelBn: 'লিঙ্গ', labelEn: 'Gender', hints: ['gender', 'sex', 'লিঙ্গ'] },
  { key: 'religion', labelBn: 'ধর্ম', labelEn: 'Religion', hints: ['religion', 'ধর্ম'] },
  { key: 'bloodGroup', labelBn: 'রক্তের গ্রুপ', labelEn: 'Blood Group', hints: ['blood', 'blood group', 'রক্তের গ্রুপ'] },
  { key: 'birthRegNo', labelBn: 'জন্ম নিবন্ধন নং', labelEn: 'Birth Reg No', hints: ['birth reg', 'brn', 'জন্ম নিবন্ধন'] },
  { key: 'presentAddress', labelBn: 'বর্তমান ঠিকানা', labelEn: 'Present Address', hints: ['present address', 'address', 'ঠিকানা'] },
  { key: 'permanentAddress', labelBn: 'স্থায়ী ঠিকানা', labelEn: 'Permanent Address', hints: ['permanent address', 'স্থায়ী ঠিকানা'] },
  { key: 'status', labelBn: 'অবস্থা (Status)', labelEn: 'Status', hints: ['status', 'অবস্থা'] },
  { key: 'photoRef', labelBn: 'ছবির ফাইল / URL', labelEn: 'Photo File / URL', hints: ['photo', 'picture', 'image', 'avatar', 'ছবি'] },
];

function buildAutoColumnMap(headers: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const field of IMPORT_FIELD_DEFS) {
    map[field.key] = autoMatchColumn(headers, field.hints);
  }
  return map;
}

function normalizeGender(raw: string): StudentRecord['gender'] {
  const v = (raw || '').trim().toLowerCase();
  if (v.includes('f') || v.includes('girl') || v.includes('মেয়ে') || v.includes('ছাত্রী')) return 'Female';
  if (v.includes('o') || v.includes('অন্যান্য')) return 'Other';
  return 'Male';
}

function normalizeReligion(raw: string): StudentRecord['religion'] {
  const v = (raw || '').trim().toLowerCase();
  if (!v) return 'Islam';
  if (v.includes('hind') || v.includes('হিন্দু') || v.includes('সনাতন')) return 'Hinduism';
  if (v.includes('christ') || v.includes('খ্রিস্ট')) return 'Christianity';
  if (v.includes('budd') || v.includes('বৌদ্ধ')) return 'Buddhism';
  if (v.includes('islam') || v.includes('muslim') || v.includes('ইসলাম')) return 'Islam';
  return 'Other';
}

function normalizeShift(raw: string): StudentRecord['shift'] {
  const v = (raw || '').trim().toLowerCase();
  if (v.includes('day') || v.includes('দিবা')) return 'Day';
  if (v.includes('full') || v.includes('পূর্ণ')) return 'Full Day';
  return 'Morning';
}

function normalizeVersion(raw: string): StudentRecord['version'] {
  const v = (raw || '').trim().toLowerCase();
  if (v.includes('eng') || v.includes('ইংলিশ') || v.includes('ইংরেজি')) return 'English Version';
  return 'Bangla';
}

function normalizeGroup(raw: string): StudentRecord['group'] {
  const v = (raw || '').trim().toLowerCase();
  if (v.includes('sci') || v.includes('বিজ্ঞান')) return 'Science';
  if (v.includes('bus') || v.includes('com') || v.includes('ব্যবসায়') || v.includes('বাণিজ্য')) return 'Business Studies';
  if (v.includes('hum') || v.includes('arts') || v.includes('মানবিক')) return 'Humanities';
  return 'General';
}

function normalizeStatus(raw: string): StudentStatus {
  const v = (raw || '').trim().toLowerCase();
  if (v.includes('trans') || v.includes('tc')) return 'Transferred';
  if (v.includes('grad') || v.includes('pass')) return 'Graduated';
  if (v.includes('inact')) return 'Inactive';
  return 'Active';
}

const EMPTY_STUDENT = (academicYear: string, defaultClass: string, defaultSection: string): Partial<StudentRecord> => ({
  studentId: `STU-${Date.now().toString().slice(-6)}`,
  admissionNo: `ADM-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
  nameBn: '',
  nameEn: '',
  fatherName: '',
  motherName: '',
  guardianName: '',
  guardianPhone: '',
  guardianRelation: 'Father',
  dob: '',
  gender: 'Male',
  bloodGroup: '',
  presentAddress: '',
  permanentAddress: '',
  className: defaultClass,
  sectionName: defaultSection,
  rollNumber: '',
  academicYear,
  admissionDate: new Date().toISOString().slice(0, 10),
  previousSchool: '',
  status: 'Active',
  registrationNo: '',
  birthRegNo: '',
  religion: 'Islam',
  shift: 'Morning',
  version: 'Bangla',
  group: 'General',
});

export const StudentManagementModule: React.FC<StudentManagementModuleProps> = ({
  lang,
  profile,
  students,
  classes,
  academicYear,
  currentUser,
  onChanged,
  onNotice,
  onOpenSmartQrScanner,
}) => {
  const [search, setSearch] = useState('');
  const [filterClass, setFilterClass] = useState('All');
  const [filterSection, setFilterSection] = useState('All');
  const [filterStatus, setFilterStatus] = useState<string>('Active');
  const [viewMode, setViewMode] = useState<'table' | 'gallery'>('table');
  const [photoFilter, setPhotoFilter] = useState<'all' | 'with_photo' | 'missing_photo'>('all');
  const [lightboxStudentId, setLightboxStudentId] = useState<string | null>(null);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Partial<StudentRecord>>(() =>
    EMPTY_STUDENT(academicYear, classes[0]?.name || 'Play', classes[0]?.sections[0]?.name || 'A')
  );
  const [profileStudent, setProfileStudent] = useState<StudentRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StudentRecord | null>(null);

  // Quick single-row photo upload ref
  const quickPhotoInputRef = useRef<HTMLInputElement>(null);
  const [quickPhotoTarget, setQuickPhotoTarget] = useState<StudentRecord | null>(null);

  // Bulk photo uploader modal state
  const [isBulkPhotoOpen, setIsBulkPhotoOpen] = useState(false);
  const [bulkPhotoItems, setBulkPhotoItems] = useState<BulkPhotoQueueEntry[]>([]);
  const [bulkPhotoClassScope, setBulkPhotoClassScope] = useState('All');
  const [bulkPhotoSectionScope, setBulkPhotoSectionScope] = useState('All');
  const [bulkPhotoBusy, setBulkPhotoBusy] = useState(false);

  // Student QR Generator & Camera Scanner state
  const [qrModalState, setQrModalState] = useState<{
    open: boolean;
    student?: StudentRecord | null;
    mode: 'single' | 'batch';
  }>({ open: false, student: null, mode: 'single' });

  // Undo / Redo Stack
  const [undoStack, setUndoStack] = useState<StudentHistorySnapshot[]>(() => loadPersistedStudentHistory().undoStack);
  const [redoStack, setRedoStack] = useState<StudentHistorySnapshot[]>(() => loadPersistedStudentHistory().redoStack);
  const [historyBusy, setHistoryBusy] = useState(false);

  // Bulk Move / Fix Class & Bulk Delete Modals
  const [isMoveClassOpen, setIsMoveClassOpen] = useState(false);
  const [moveBulkClass, setMoveBulkClass] = useState(classes[1]?.name || classes[0]?.name || 'Class 6');
  const [moveBulkSection, setMoveBulkSection] = useState(classes[1]?.sections[0]?.name || 'A');
  const [moveBulkYearMode, setMoveBulkYearMode] = useState<'keep' | 'set'>('keep');
  const [moveBulkYear, setMoveBulkYear] = useState(academicYear);
  const [movePerStudentMap, setMovePerStudentMap] = useState<
    Record<string, { className: string; sectionName: string }>
  >({});
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);

  // Bulk Promote Modal
  const [isPromoteOpen, setIsPromoteOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [promoteTargetClass, setPromoteTargetClass] = useState(classes[1]?.name || classes[0]?.name || 'Class 1');
  const [promoteTargetSection, setPromoteTargetSection] = useState(classes[1]?.sections[0]?.name || 'A');
  const [promoteTargetYear, setPromoteTargetYear] = useState(() => {
    const raw = (academicYear || '2026-2027').trim();
    const rangeMatch = raw.match(/^(\d{4})\s*-\s*(\d{4})$/);
    if (rangeMatch) {
      return `${Number(rangeMatch[1]) + 1}-${Number(rangeMatch[2]) + 1}`;
    }
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? String(num + 1) : '2027-2028';
  });

  // Bulk Import Preview
  const [importPreview, setImportPreview] = useState<ImportPreviewState | null>(null);
  const [importingBusy, setImportingBusy] = useState(false);

  const selectedClassObj = useMemo(
    () => classes.find(c => c.name === form.className),
    [classes, form.className]
  );

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students
      .filter(s => {
        if (filterClass !== 'All' && s.className !== filterClass) return false;
        if (filterSection !== 'All' && s.sectionName !== filterSection) return false;
        if (filterStatus !== 'All' && s.status !== filterStatus) return false;
        if (q) {
          const hay = `${s.studentId} ${s.admissionNo} ${s.nameBn} ${s.nameEn} ${s.fatherName} ${s.guardianPhone} ${s.rollNumber}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => Number(toAsciiDigits(a.rollNumber || '9999') || 9999) - Number(toAsciiDigits(b.rollNumber || '9999') || 9999));
  }, [students, search, filterClass, filterSection, filterStatus]);

  const photoCoverage = useMemo(() => {
    const total = filteredStudents.length;
    const withPhoto = filteredStudents.filter(s => Boolean(s.photoDataUrl)).length;
    return { total, withPhoto, missing: Math.max(0, total - withPhoto) };
  }, [filteredStudents]);

  const galleryStudents = useMemo(() => {
    if (photoFilter === 'with_photo') return filteredStudents.filter(s => Boolean(s.photoDataUrl));
    if (photoFilter === 'missing_photo') return filteredStudents.filter(s => !s.photoDataUrl);
    return filteredStudents;
  }, [filteredStudents, photoFilter]);

  const lightboxStudent = useMemo(() => {
    if (!lightboxStudentId) return null;
    return (
      galleryStudents.find(s => s.id === lightboxStudentId) ||
      students.find(s => s.id === lightboxStudentId) ||
      null
    );
  }, [galleryStudents, students, lightboxStudentId]);

  const lightboxIndex = useMemo(() => {
    if (!lightboxStudentId) return -1;
    return galleryStudents.findIndex(s => s.id === lightboxStudentId);
  }, [galleryStudents, lightboxStudentId]);

  // Duplicate check on current form
  const duplicateWarning = useMemo(() => {
    if (!isFormOpen) return null;
    const dup = students.find(
      s =>
        s.id !== editingId &&
        ((form.admissionNo && s.admissionNo === form.admissionNo.trim()) ||
          (form.className &&
            form.sectionName &&
            form.rollNumber &&
            s.className === form.className &&
            s.sectionName === form.sectionName &&
            s.rollNumber === form.rollNumber.trim() &&
            s.academicYear === (form.academicYear || academicYear)))
    );
    if (!dup) return null;
    return tr(
      lang,
      `সতর্কতা: সম্ভাব্য ডুপ্লিকেট শিক্ষার্থী পাওয়া গেছে (${dup.nameEn || dup.nameBn}, রোল ${dup.rollNumber}, ভর্তি নং ${dup.admissionNo})`,
      `Duplicate warning: matches existing student ${dup.nameEn || dup.nameBn} (Roll ${dup.rollNumber}, Adm ${dup.admissionNo})`
    );
  }, [isFormOpen, students, editingId, form, academicYear, lang]);

  const handlePhotoUpload = async (file: File, field: 'photoDataUrl' | 'guardianPhotoDataUrl') => {
    try {
      const compressed = await processStudentPhotoFile(file);
      setForm(prev => ({
        ...prev,
        [field]: compressed,
        ...(field === 'photoDataUrl' ? { photoFileName: file.name } : {}),
      }));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to process photo');
    }
  };

  const handleQuickPhotoFile = async (file: File) => {
    if (!quickPhotoTarget) return;
    try {
      const compressed = await processStudentPhotoFile(file);
      const updated: StudentRecord = {
        ...quickPhotoTarget,
        photoDataUrl: compressed,
        photoFileName: file.name,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser.username,
      };
      await erpDb.students.put(updated);
      void syncStudentsToServer([updated]);
      await recordErpAudit({
        actorUsername: currentUser.username,
        actorRole: currentUser.role,
        action: 'update',
        module: 'Students',
        targetId: updated.id,
        summary: `Uploaded photo for ${updated.nameEn} (${updated.studentId})`,
      });
      if (profileStudent?.id === updated.id) {
        setProfileStudent(updated);
      }
      setQuickPhotoTarget(null);
      onChanged();
      onNotice(
        tr(
          lang,
          `${updated.nameBn || updated.nameEn}-এর ছবি সংরক্ষিত হয়েছে (এডমিট ও রেজাল্ট কার্ডে ব্যবহার হবে)।`,
          `Photo saved for ${updated.nameEn} (ready for Admit, ID & Result Cards).`
        )
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Photo upload failed');
    }
  };

  const handleRemoveStudentPhoto = async (stu: StudentRecord) => {
    const updated: StudentRecord = {
      ...stu,
      photoDataUrl: undefined,
      photoFileName: undefined,
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser.username,
    };
    await erpDb.students.put(updated);
    void syncStudentsToServer([updated]);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'update',
      module: 'Students',
      targetId: updated.id,
      summary: `Removed photo for ${updated.nameEn} (${updated.studentId})`,
    });
    if (profileStudent?.id === updated.id) {
      setProfileStudent(updated);
    }
    onChanged();
    onNotice(
      tr(
        lang,
        `${updated.nameBn || updated.nameEn}-এর ছবি সরানো হয়েছে।`,
        `Removed photo for ${updated.nameEn}.`
      )
    );
  };

  const handleBulkPhotoFiles = async (files: FileList | File[]) => {
    const fileArr = Array.from(files).filter(f => f.type.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif)$/i.test(f.name));
    if (fileArr.length === 0) {
      onNotice(tr(lang, 'সঠিক ছবি ফাইল (.jpg, .png, .webp) নির্বাচন করুন।', 'Please select valid image files (.jpg, .png, .webp).'));
      return;
    }
    setBulkPhotoBusy(true);
    try {
      const prepared: BulkPhotoQueueEntry[] = [];
      for (let i = 0; i < fileArr.length; i++) {
        const f = fileArr[i];
        const dataUrl = await processStudentPhotoFile(f);
        const match = matchPhotoFileNameToStudents(
          f.name,
          students,
          bulkPhotoClassScope,
          bulkPhotoSectionScope
        );
        prepared.push({
          id: `bphoto-${Date.now()}-${i}`,
          fileName: f.name,
          dataUrl,
          matchedStudentId: match.studentId,
          matchReason: match.reason,
          confidence: match.confidence,
        });
      }
      setBulkPhotoItems(prev => [...prev, ...prepared]);
      setIsBulkPhotoOpen(true);
    } finally {
      setBulkPhotoBusy(false);
    }
  };

  const handleRerunBulkPhotoMatch = (nextClassScope: string, nextSectionScope: string) => {
    setBulkPhotoClassScope(nextClassScope);
    setBulkPhotoSectionScope(nextSectionScope);
    setBulkPhotoItems(prev =>
      prev.map(item => {
        const match = matchPhotoFileNameToStudents(
          item.fileName,
          students,
          nextClassScope,
          nextSectionScope
        );
        return {
          ...item,
          matchedStudentId: match.studentId,
          matchReason: match.reason,
          confidence: match.confidence,
        };
      })
    );
  };

  const handleCommitBulkPhotos = async () => {
    const matchedEntries = bulkPhotoItems.filter(item => Boolean(item.matchedStudentId));
    if (matchedEntries.length === 0) {
      onNotice(tr(lang, 'অন্তত একটি ছবি শিক্ষার্থীর সাথে সংযুক্ত করুন।', 'Match at least one photo to a student first.'));
      return;
    }

    setBulkPhotoBusy(true);
    try {
      const now = new Date().toISOString();
      const updatedMap = new Map<string, StudentRecord>();
      for (const item of matchedEntries) {
        const stu = students.find(s => s.id === item.matchedStudentId);
        if (!stu) continue;
        updatedMap.set(stu.id, {
          ...stu,
          photoDataUrl: item.dataUrl,
          photoFileName: item.fileName,
          updatedAt: now,
          updatedBy: currentUser.username,
        });
      }
      const toSave = Array.from(updatedMap.values());
      if (toSave.length > 0) {
        await erpDb.students.bulkPut(toSave);
        void syncStudentsToServer(toSave);
        await recordErpAudit({
          actorUsername: currentUser.username,
          actorRole: currentUser.role,
          action: 'update',
          module: 'Students',
          summary: `Bulk uploaded & matched ${toSave.length} student photographs`,
        });
      }
      setBulkPhotoItems([]);
      setIsBulkPhotoOpen(false);
      onChanged();
      onNotice(
        tr(
          lang,
          `${formatNum(toSave.length, lang)} জন শিক্ষার্থীর ছবি সফলভাবে আপলোড হয়েছে।`,
          `Saved photographs for ${toSave.length} students (now active in Admit Cards, ID Cards & Result Cards).`
        )
      );
    } finally {
      setBulkPhotoBusy(false);
    }
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nameEn?.trim() && !form.nameBn?.trim()) {
      onNotice(tr(lang, 'শিক্ষার্থীর নাম লিখুন।', 'Student name is required.'));
      return;
    }
    const now = new Date().toISOString();
    const existing = editingId ? students.find(s => s.id === editingId) : undefined;

    const record: StudentRecord = {
      id: existing?.id || `stu-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      studentId: (form.studentId || '').trim() || `STU-${Date.now().toString().slice(-6)}`,
      admissionNo: (form.admissionNo || '').trim() || `ADM-${Date.now().toString().slice(-6)}`,
      nameBn: (form.nameBn || form.nameEn || '').trim(),
      nameEn: (form.nameEn || form.nameBn || '').trim(),
      fatherName: (form.fatherName || '').trim(),
      motherName: (form.motherName || '').trim(),
      guardianName: (form.guardianName || form.fatherName || '').trim(),
      guardianPhone: (form.guardianPhone || '').trim(),
      guardianRelation: form.guardianRelation || 'Father',
      dob: form.dob || '',
      gender: form.gender || 'Male',
      bloodGroup: form.bloodGroup || '',
      presentAddress: form.presentAddress || '',
      permanentAddress: form.permanentAddress || '',
      className: form.className || classes[0]?.name || 'Play',
      sectionName: form.sectionName || 'A',
      rollNumber: (form.rollNumber || '').trim(),
      academicYear: form.academicYear || academicYear,
      admissionDate: form.admissionDate || now.slice(0, 10),
      previousSchool: form.previousSchool || '',
      photoDataUrl: form.photoDataUrl,
      photoFileName: form.photoFileName,
      guardianPhotoDataUrl: form.guardianPhotoDataUrl,
      status: (form.status as StudentStatus) || 'Active',
      registrationNo: form.registrationNo || '',
      birthRegNo: (form.birthRegNo || '').trim(),
      religion: form.religion || 'Islam',
      shift: form.shift || 'Morning',
      version: form.version || 'Bangla',
      group: form.group || 'General',
      academicHistory: existing?.academicHistory || [
        {
          academicYear: form.academicYear || academicYear,
          className: form.className || 'Play',
          sectionName: form.sectionName || 'A',
          rollNumber: form.rollNumber || '',
          promotedAt: now,
          remarks: 'Admission',
        },
      ],
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      createdBy: existing?.createdBy || currentUser.username,
      updatedBy: currentUser.username,
      qrToken: existing?.qrToken || generateSecureQrToken(),
      qrTokenVersion: existing?.qrTokenVersion || 1,
      qrTokenStatus: existing?.qrTokenStatus || 'active',
      qrTokenGeneratedAt: existing?.qrTokenGeneratedAt || now,
      qrTokenRevokedAt: existing?.qrTokenRevokedAt,
    };

    const pushUndoEntry = (entry: Omit<StudentHistorySnapshot, 'id' | 'timestamp'>) => {
      const snap: StudentHistorySnapshot = {
        ...entry,
        id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
      };
      setUndoStack(prev => {
        const next = [...prev.slice(-14), snap];
        persistStudentHistory(next, []);
        return next;
      });
      setRedoStack([]);
    };

    await erpDb.students.put(record);
    void syncStudentsToServer([record]);
    pushUndoEntry({
      labelBn: existing
        ? `তথ্য হালনাগাদ (${record.nameBn || record.nameEn})`
        : `নতুন ভর্তি (${record.nameBn || record.nameEn})`,
      labelEn: existing ? `Edit (${record.nameEn})` : `Add (${record.nameEn})`,
      beforeRecords: existing ? [existing] : [],
      createdIds: existing ? [] : [record.id],
      afterRecords: [record],
      deletedIds: [],
    });
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: existing ? 'update' : 'create',
      module: 'Students',
      targetId: record.id,
      summary: `${existing ? 'Updated' : 'Admitted'} student ${record.nameEn} (${record.className}-${record.sectionName}, Roll ${record.rollNumber})`,
    });

    setIsFormOpen(false);
    setEditingId(null);
    onChanged();
    onNotice(tr(lang, 'শিক্ষার্থীর তথ্য ও এনক্রিপ্টেড QR কোড সংরক্ষিত হয়েছে।', 'Student record & QR token saved.'));
  };

  const pushUndoSnapshot = useCallback((entry: Omit<StudentHistorySnapshot, 'id' | 'timestamp'>) => {
    const snap: StudentHistorySnapshot = {
      ...entry,
      id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    setUndoStack(prev => {
      const next = [...prev.slice(-14), snap];
      persistStudentHistory(next, []);
      return next;
    });
    setRedoStack([]);
  }, []);

  const handleUndo = useCallback(async () => {
    if (historyBusy || undoStack.length === 0) return;
    const snap = undoStack[undoStack.length - 1];
    setHistoryBusy(true);
    try {
      if (snap.createdIds.length > 0) {
        await erpDb.students.bulkDelete(snap.createdIds);
        void deleteStudentsOnServer(snap.createdIds);
      }
      if (snap.beforeRecords.length > 0) {
        await erpDb.students.bulkPut(snap.beforeRecords);
        void syncStudentsToServer(snap.beforeRecords);
      }
      const nextUndo = undoStack.slice(0, -1);
      const nextRedo = [...redoStack.slice(-14), snap];
      setUndoStack(nextUndo);
      setRedoStack(nextRedo);
      persistStudentHistory(nextUndo, nextRedo);
      setSelectedIds(new Set());
      await recordErpAudit({
        actorUsername: currentUser.username,
        actorRole: currentUser.role,
        action: 'update',
        module: 'Students',
        summary: `Undo action: ${snap.labelEn}`,
      });
      onChanged();
      onNotice(
        tr(
          lang,
          `পূর্বাবস্থায় ফেরানো হয়েছে: ${snap.labelBn}`,
          `Undone: ${snap.labelEn}`
        )
      );
    } finally {
      setHistoryBusy(false);
    }
  }, [historyBusy, undoStack, redoStack, currentUser.username, currentUser.role, lang, onChanged, onNotice]);

  const handleRedo = useCallback(async () => {
    if (historyBusy || redoStack.length === 0) return;
    const snap = redoStack[redoStack.length - 1];
    setHistoryBusy(true);
    try {
      if (snap.deletedIds.length > 0) {
        await erpDb.students.bulkDelete(snap.deletedIds);
        void deleteStudentsOnServer(snap.deletedIds);
      }
      if (snap.afterRecords.length > 0) {
        await erpDb.students.bulkPut(snap.afterRecords);
        void syncStudentsToServer(snap.afterRecords);
      }
      const nextRedo = redoStack.slice(0, -1);
      const nextUndo = [...undoStack.slice(-14), snap];
      setUndoStack(nextUndo);
      setRedoStack(nextRedo);
      persistStudentHistory(nextUndo, nextRedo);
      setSelectedIds(new Set());
      await recordErpAudit({
        actorUsername: currentUser.username,
        actorRole: currentUser.role,
        action: 'update',
        module: 'Students',
        summary: `Redo action: ${snap.labelEn}`,
      });
      onChanged();
      onNotice(
        tr(
          lang,
          `পুনরায় প্রয়োগ করা হয়েছে: ${snap.labelBn}`,
          `Redone: ${snap.labelEn}`
        )
      );
    } finally {
      setHistoryBusy(false);
    }
  }, [historyBusy, redoStack, undoStack, currentUser.username, currentUser.role, lang, onChanged, onNotice]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (undoStack.length > 0) {
          e.preventDefault();
          void handleUndo();
        }
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        if (redoStack.length > 0) {
          e.preventDefault();
          void handleRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, undoStack.length, redoStack.length]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const victim = deleteTarget;
    await erpDb.students.delete(victim.id);
    void deleteStudentsOnServer([victim.id]);
    pushUndoSnapshot({
      labelBn: `শিক্ষার্থী মুছে ফেলা (${victim.nameBn || victim.nameEn})`,
      labelEn: `Delete student (${victim.nameEn})`,
      beforeRecords: [victim],
      createdIds: [],
      afterRecords: [],
      deletedIds: [victim.id],
    });
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'delete',
      module: 'Students',
      targetId: victim.id,
      summary: `Deleted student ${victim.nameEn} (${victim.admissionNo})`,
    });
    setDeleteTarget(null);
    onChanged();
    onNotice(tr(lang, 'শিক্ষার্থীর তথ্য মুছে ফেলা হয়েছে (ভুল হলে Undo করুন)।', 'Student record deleted (click Undo to restore).'));
  };

  const handleConfirmBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    const targets = students.filter(s => selectedIds.has(s.id));
    if (targets.length === 0) return;
    const ids = targets.map(t => t.id);
    await erpDb.students.bulkDelete(ids);
    void deleteStudentsOnServer(ids);
    pushUndoSnapshot({
      labelBn: `একসাথে ${formatNum(targets.length, lang)} জন মুছে ফেলা`,
      labelEn: `Bulk delete (${targets.length} students)`,
      beforeRecords: targets,
      createdIds: [],
      afterRecords: [],
      deletedIds: ids,
    });
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'delete',
      module: 'Students',
      summary: `Bulk deleted ${targets.length} students`,
    });
    setSelectedIds(new Set());
    setIsBulkDeleteOpen(false);
    onChanged();
    onNotice(
      tr(
        lang,
        `${formatNum(targets.length, lang)} জন শিক্ষার্থী মুছে ফেলা হয়েছে (ভুল হলে Undo করুন)।`,
        `Deleted ${targets.length} students (click Undo to restore).`
      )
    );
  };

  const openMoveClassModal = () => {
    const targets = students.filter(s => selectedIds.has(s.id));
    if (targets.length === 0) return;
    const currentSet = new Set(targets.map(t => t.className));
    const suggestedClassObj =
      classes.find(c => !currentSet.has(c.name)) || classes[1] || classes[0];
    const suggestedClass = suggestedClassObj?.name || 'Class 6';
    const suggestedSection = suggestedClassObj?.sections[0]?.name || 'A';
    setMoveBulkClass(suggestedClass);
    setMoveBulkSection(suggestedSection);
    setMoveBulkYearMode('keep');
    setMoveBulkYear(academicYear);
    const initialMap: Record<string, { className: string; sectionName: string }> = {};
    targets.forEach(t => {
      initialMap[t.id] = { className: t.className, sectionName: t.sectionName };
    });
    setMovePerStudentMap(initialMap);
    setIsMoveClassOpen(true);
  };

  const handleApplyClassToAllSelected = () => {
    setMovePerStudentMap(prev => {
      const next: Record<string, { className: string; sectionName: string }> = {};
      Object.keys(prev).forEach(id => {
        next[id] = { className: moveBulkClass, sectionName: moveBulkSection };
      });
      return next;
    });
  };

  const handleCommitMoveClass = async () => {
    const targets = students.filter(s => selectedIds.has(s.id));
    if (targets.length === 0) return;
    const now = new Date().toISOString();
    const beforeRecords: StudentRecord[] = [];
    const afterRecords: StudentRecord[] = [];

    for (const s of targets) {
      const nextAssignment = movePerStudentMap[s.id] || {
        className: moveBulkClass,
        sectionName: moveBulkSection,
      };
      const nextYear = moveBulkYearMode === 'set' && moveBulkYear.trim() ? moveBulkYear.trim() : s.academicYear;
      if (
        nextAssignment.className === s.className &&
        nextAssignment.sectionName === s.sectionName &&
        nextYear === s.academicYear
      ) {
        continue;
      }
      beforeRecords.push(s);
      afterRecords.push({
        ...s,
        className: nextAssignment.className,
        sectionName: nextAssignment.sectionName,
        academicYear: nextYear,
        academicHistory: [
          ...(s.academicHistory || []),
          {
            academicYear: nextYear,
            className: nextAssignment.className,
            sectionName: nextAssignment.sectionName,
            rollNumber: s.rollNumber,
            promotedAt: now,
            remarks: `Class corrected from ${s.className} (${s.sectionName})`,
          },
        ],
        updatedAt: now,
        updatedBy: currentUser.username,
      });
    }

    if (afterRecords.length === 0) {
      setIsMoveClassOpen(false);
      onNotice(tr(lang, 'কোনো শ্রেণি পরিবর্তন নির্বাচন করা হয়নি।', 'No class/section changes detected.'));
      return;
    }

    await erpDb.students.bulkPut(afterRecords);
    void syncStudentsToServer(afterRecords);
    const destSummary =
      new Set(afterRecords.map(r => r.className)).size === 1
        ? afterRecords[0].className
        : tr(lang, 'বিভিন্ন শ্রেণি', 'Multiple Classes');
    pushUndoSnapshot({
      labelBn: `শ্রেণি পরিবর্তন (${formatNum(afterRecords.length, lang)} জন → ${destSummary})`,
      labelEn: `Move ${afterRecords.length} student(s) → ${destSummary}`,
      beforeRecords,
      createdIds: [],
      afterRecords,
      deletedIds: [],
    });
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'update',
      module: 'Students',
      summary: `Corrected class/section for ${afterRecords.length} student(s) → ${destSummary}`,
    });
    setSelectedIds(new Set());
    setIsMoveClassOpen(false);
    onChanged();
    onNotice(
      tr(
        lang,
        `${formatNum(afterRecords.length, lang)} জন শিক্ষার্থীকে সঠিক শ্রেণি ও সেকশনে স্থানান্তর করা হয়েছে।`,
        `Moved ${afterRecords.length} student(s) to their updated class & section.`
      )
    );
  };

  const handlePromoteSelected = async () => {
    if (selectedIds.size === 0) return;
    const now = new Date().toISOString();
    const targets = students.filter(s => selectedIds.has(s.id));
    const afterRecords: StudentRecord[] = [];
    for (const s of targets) {
      const history = [
        ...(s.academicHistory || []),
        {
          academicYear: promoteTargetYear,
          className: promoteTargetClass,
          sectionName: promoteTargetSection,
          rollNumber: s.rollNumber,
          promotedAt: now,
          remarks: `Promoted from ${s.className} (${s.academicYear})`,
        },
      ];
      afterRecords.push({
        ...s,
        className: promoteTargetClass,
        sectionName: promoteTargetSection,
        academicYear: promoteTargetYear,
        academicHistory: history,
        updatedAt: now,
        updatedBy: currentUser.username,
      });
    }
    await erpDb.students.bulkPut(afterRecords);
    void syncStudentsToServer(afterRecords);
    pushUndoSnapshot({
      labelBn: `প্রমোশন (${formatNum(targets.length, lang)} জন → ${promoteTargetClass})`,
      labelEn: `Promote (${targets.length} → ${promoteTargetClass})`,
      beforeRecords: targets,
      createdIds: [],
      afterRecords,
      deletedIds: [],
    });
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'update',
      module: 'Students',
      summary: `Promoted ${targets.length} students to ${promoteTargetClass}-${promoteTargetSection} (${promoteTargetYear})`,
    });
    setSelectedIds(new Set());
    setIsPromoteOpen(false);
    onChanged();
    onNotice(tr(lang, `${targets.length} জন শিক্ষার্থীকে প্রমোশন দেওয়া হয়েছে।`, `Promoted ${targets.length} students.`));
  };

  const handleBulkFile = async (file: File) => {
    try {
      const lower = file.name.toLowerCase();
      const buffer = lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')
        ? await file.arrayBuffer()
        : null;
      const parsed = buffer
        ? await parseExcelBufferSheet(buffer, file.name, file.size)
        : await parseDocumentLocally(file);

      if (parsed.rows.length === 0) {
        onNotice(tr(lang, 'ফাইলে কোনো সারণি ডেটা পাওয়া যায়নি।', 'No tabular rows detected in file.'));
        return;
      }

      const autoMap = buildAutoColumnMap(parsed.headers);
      const fallbackClassObj =
        filterClass !== 'All'
          ? classes.find(c => c.name === filterClass)
          : classes.find(c => c.name === 'Class 6') || classes[0];
      const defaultCls = fallbackClassObj?.name || classes[0]?.name || 'Class 6';
      const defaultSec =
        filterSection !== 'All'
          ? filterSection
          : fallbackClassObj?.sections[0]?.name || 'A';

      setImportPreview({
        fileName: file.name,
        fileSize: file.size,
        excelBuffer: buffer,
        sheetNames: parsed.sheetNames || [],
        activeSheet: parsed.activeSheet || parsed.sheetNames?.[0] || '',
        headers: parsed.headers,
        rows: parsed.rows,
        map: autoMap,
        defaultClass: defaultCls,
        defaultSection: defaultSec,
        defaultYear: academicYear,
        classOverrideMode: 'fallback',
        duplicateMode: 'upsert',
        attachedPhotos: {},
      });
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to parse file');
    }
  };

  const handleSwitchImportSheet = async (sheetName: string) => {
    if (!importPreview?.excelBuffer) return;
    const parsed = await parseExcelBufferSheet(
      importPreview.excelBuffer,
      importPreview.fileName,
      importPreview.fileSize,
      sheetName
    );
    setImportPreview(prev =>
      prev
        ? {
            ...prev,
            activeSheet: sheetName,
            headers: parsed.headers,
            rows: parsed.rows,
            map: buildAutoColumnMap(parsed.headers),
          }
        : null
    );
  };

  const handleAttachImportPhotos = async (files: FileList | File[]) => {
    const fileArr = Array.from(files).filter(f => f.type.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif)$/i.test(f.name));
    if (fileArr.length === 0) return;
    const nextPhotos: Record<string, { fileName: string; dataUrl: string }> = {
      ...(importPreview?.attachedPhotos || {}),
    };
    for (const f of fileArr) {
      const dataUrl = await processStudentPhotoFile(f);
      const baseNoExt = f.name.replace(/\.[^/.]+$/, '').trim().toLowerCase();
      nextPhotos[f.name.trim().toLowerCase()] = { fileName: f.name, dataUrl };
      nextPhotos[baseNoExt] = { fileName: f.name, dataUrl };
      nextPhotos[baseNoExt.replace(/[\s_-]+/g, '')] = { fileName: f.name, dataUrl };
    }
    setImportPreview(prev => (prev ? { ...prev, attachedPhotos: nextPhotos } : null));
  };

  const handleCommitBulkImport = async () => {
    if (!importPreview) return;
    setImportingBusy(true);
    try {
      const now = new Date().toISOString();
      const m = importPreview.map;
      const attached = importPreview.attachedPhotos;

      const lookupExisting = (stuId: string, admNo: string, cls: string, sec: string, roll: string, yr: string) => {
        if (stuId) {
          const byId = students.find(s => s.studentId.trim().toLowerCase() === stuId.trim().toLowerCase());
          if (byId) return byId;
        }
        if (admNo) {
          const byAdm = students.find(s => s.admissionNo.trim().toLowerCase() === admNo.trim().toLowerCase());
          if (byAdm) return byAdm;
        }
        if (cls && sec && roll) {
          const cleanRoll = toAsciiDigits(roll).trim();
          const byRoll = students.find(
            s =>
              s.className === cls &&
              s.sectionName === sec &&
              toAsciiDigits(s.rollNumber).trim() === cleanRoll &&
              (!yr || !s.academicYear || s.academicYear === yr)
          );
          if (byRoll) return byRoll;
        }
        return undefined;
      };

      const findAttachedPhoto = (photoRefVal: string, stuId: string, admNo: string, roll: string): { fileName?: string; dataUrl?: string } => {
        if (photoRefVal && (photoRefVal.startsWith('data:image/') || /^https?:\/\//i.test(photoRefVal))) {
          return { dataUrl: photoRefVal };
        }
        const candidates = [
          photoRefVal,
          photoRefVal.replace(/\.[^/.]+$/, ''),
          stuId,
          admNo,
          roll,
        ]
          .map(c => (c || '').trim().toLowerCase())
          .filter(Boolean);

        for (const cand of candidates) {
          const hit = attached[cand] || attached[cand.replace(/[\s_-]+/g, '')];
          if (hit) return { fileName: hit.fileName, dataUrl: hit.dataUrl };
        }
        return photoRefVal ? { fileName: photoRefVal } : {};
      };

      const toUpsert: StudentRecord[] = [];
      const beforeRecords: StudentRecord[] = [];
      const createdIds: string[] = [];
      let insertedCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;

      importPreview.rows.forEach((r, idx) => {
        const rawEn = (m.nameEn ? r[m.nameEn] : '') || '';
        const rawBn = (m.nameBn ? r[m.nameBn] : '') || '';
        const nameEn = (rawEn || rawBn).trim();
        const nameBn = (rawBn || rawEn).trim();
        if (!nameEn) {
          skippedCount++;
          return;
        }

        const rawStudentId = (m.studentId ? r[m.studentId] : '').trim();
        const rawAdmNo = (m.admissionNo ? r[m.admissionNo] : '').trim();
        const excelClass = (m.className ? r[m.className] : '').trim();
        const excelSection = (m.sectionName ? r[m.sectionName] : '').trim();
        const rawClass =
          importPreview.classOverrideMode === 'override_all'
            ? (importPreview.defaultClass || classes[0]?.name || 'Class 6').trim()
            : (excelClass || importPreview.defaultClass || classes[0]?.name || 'Class 6').trim();
        const rawSection =
          importPreview.classOverrideMode === 'override_all'
            ? (importPreview.defaultSection || 'A').trim()
            : (excelSection || importPreview.defaultSection || 'A').trim();
        const rawRoll = toAsciiDigits((m.rollNumber ? r[m.rollNumber] : '') || String(idx + 1)).trim();
        const rawYear = ((m.academicYear ? r[m.academicYear] : '') || importPreview.defaultYear || academicYear).trim();

        const existing =
          importPreview.duplicateMode === 'insert_all'
            ? undefined
            : lookupExisting(rawStudentId, rawAdmNo, rawClass, rawSection, rawRoll, rawYear);

        if (existing && importPreview.duplicateMode === 'skip_existing') {
          skippedCount++;
          return;
        }

        const photoRefVal = (m.photoRef ? r[m.photoRef] : '').trim();
        const resolvedStuId = rawStudentId || existing?.studentId || `STU-${Date.now().toString().slice(-4)}-${idx + 1}`;
        const resolvedAdmNo = rawAdmNo || existing?.admissionNo || `ADM-${rawYear.slice(0, 4)}-${idx + 101}`;
        const matchedPhoto = findAttachedPhoto(photoRefVal, resolvedStuId, resolvedAdmNo, rawRoll);

        const fatherName = (m.fatherName ? r[m.fatherName] : '') || existing?.fatherName || '';
        const motherName = (m.motherName ? r[m.motherName] : '') || existing?.motherName || '';
        const guardianName = (m.guardianName ? r[m.guardianName] : '') || fatherName || existing?.guardianName || '';
        const guardianPhone = toAsciiDigits((m.guardianPhone ? r[m.guardianPhone] : '') || existing?.guardianPhone || '');

        const record: StudentRecord = {
          id: existing?.id || `stu-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          studentId: resolvedStuId,
          admissionNo: resolvedAdmNo,
          registrationNo: (m.registrationNo ? r[m.registrationNo] : '') || existing?.registrationNo || '',
          nameEn,
          nameBn: nameBn || nameEn,
          fatherName: fatherName.trim(),
          motherName: motherName.trim(),
          guardianName: guardianName.trim(),
          guardianPhone: guardianPhone.trim(),
          guardianRelation: existing?.guardianRelation || 'Father',
          dob: normalizeImportedDate(m.dob ? r[m.dob] : '') || existing?.dob || '',
          gender: m.gender && r[m.gender] ? normalizeGender(r[m.gender]) : existing?.gender || 'Male',
          bloodGroup: (m.bloodGroup ? r[m.bloodGroup] : '') || existing?.bloodGroup || '',
          religion: m.religion && r[m.religion] ? normalizeReligion(r[m.religion]) : existing?.religion || 'Islam',
          birthRegNo: toAsciiDigits((m.birthRegNo ? r[m.birthRegNo] : '') || existing?.birthRegNo || ''),
          presentAddress: (m.presentAddress ? r[m.presentAddress] : '') || existing?.presentAddress || '',
          permanentAddress: (m.permanentAddress ? r[m.permanentAddress] : '') || existing?.permanentAddress || '',
          className: rawClass,
          sectionName: rawSection,
          rollNumber: rawRoll,
          shift: m.shift && r[m.shift] ? normalizeShift(r[m.shift]) : existing?.shift || 'Morning',
          version: m.version && r[m.version] ? normalizeVersion(r[m.version]) : existing?.version || 'Bangla',
          group: m.group && r[m.group] ? normalizeGroup(r[m.group]) : existing?.group || 'General',
          academicYear: rawYear,
          admissionDate: existing?.admissionDate || now.slice(0, 10),
          status: m.status && r[m.status] ? normalizeStatus(r[m.status]) : existing?.status || 'Active',
          photoDataUrl: matchedPhoto.dataUrl || existing?.photoDataUrl,
          photoFileName: matchedPhoto.fileName || existing?.photoFileName,
          guardianPhotoDataUrl: existing?.guardianPhotoDataUrl,
          academicHistory: existing?.academicHistory || [
            {
              academicYear: rawYear,
              className: rawClass,
              sectionName: rawSection,
              rollNumber: rawRoll,
              promotedAt: now,
              remarks: 'Excel Import',
            },
          ],
          createdAt: existing?.createdAt || now,
          updatedAt: now,
          createdBy: existing?.createdBy || currentUser.username,
          updatedBy: currentUser.username,
          qrToken: existing?.qrToken || generateSecureQrToken(),
          qrTokenVersion: existing?.qrTokenVersion || 1,
          qrTokenStatus: existing?.qrTokenStatus || 'active',
          qrTokenGeneratedAt: existing?.qrTokenGeneratedAt || now,
          qrTokenRevokedAt: existing?.qrTokenRevokedAt,
        };

        if (existing) {
          updatedCount++;
          beforeRecords.push(existing);
        } else {
          insertedCount++;
          createdIds.push(record.id);
        }
        toUpsert.push(record);
      });

      if (toUpsert.length > 0) {
        await erpDb.students.bulkPut(toUpsert);
        void syncStudentsToServer(toUpsert);
        pushUndoSnapshot({
          labelBn: `Excel ইমপোর্ট (${formatNum(insertedCount, lang)} নতুন, ${formatNum(updatedCount, lang)} আপডেট)`,
          labelEn: `Excel import (${insertedCount} added, ${updatedCount} updated)`,
          beforeRecords,
          createdIds,
          afterRecords: toUpsert,
          deletedIds: [],
        });
        await recordErpAudit({
          actorUsername: currentUser.username,
          actorRole: currentUser.role,
          action: 'import',
          module: 'Students',
          summary: `Imported ${insertedCount} new & updated ${updatedCount} students from ${importPreview.fileName}`,
        });
      }

      setImportPreview(null);
      onChanged();
      onNotice(
        tr(
          lang,
          `ইমপোর্ট সম্পন্ন: নতুন ${formatNum(insertedCount, lang)} জন, আপডেট ${formatNum(updatedCount, lang)} জন। ভুল হলে Undo বাটনে ক্লিক করে ফিরিয়ে নিন।`,
          `Import complete: ${insertedCount} added, ${updatedCount} updated, ${skippedCount} skipped. Use Undo anytime to revert.`
        )
      );
    } finally {
      setImportingBusy(false);
    }
  };

  const handleDownloadSampleTemplate = () => {
    const headers = [
      'Student ID',
      'Admission No',
      'Name (English)',
      'Name (Bangla)',
      'Class',
      'Section',
      'Roll',
      'Shift',
      'Version',
      'Group',
      'Father Name',
      'Mother Name',
      'Guardian Phone',
      'Date of Birth',
      'Gender',
      'Religion',
      'Blood Group',
      'Birth Reg No',
      'Present Address',
      'Academic Year',
      'Status',
      'Photo File',
    ];
    const sampleRows = [
      [
        '2026001',
        'ADM-2026-001',
        'Arafat Rahman',
        'আরাফাত রহমান',
        classes[0]?.name || 'Class 6',
        classes[0]?.sections[0]?.name || 'A',
        '1',
        'Morning',
        'Bangla',
        'General',
        'Md. Mizanur Rahman',
        'Fatema Begum',
        '01711000001',
        '2014-05-12',
        'Male',
        'Islam',
        'B+',
        '20141234567890123',
        'Medical Pakar Matha, Rangpur',
        academicYear,
        'Active',
        '2026001.jpg',
      ],
      [
        '2026002',
        'ADM-2026-002',
        'Nusrat Jahan',
        'নুসরাত জাহান',
        classes[0]?.name || 'Class 6',
        classes[0]?.sections[0]?.name || 'A',
        '2',
        'Morning',
        'Bangla',
        'General',
        'Abdur Rahim',
        'Salma Khatun',
        '01711000002',
        '2014-08-20',
        'Female',
        'Islam',
        'O+',
        '20141234567890124',
        'Dhap, Rangpur',
        academicYear,
        'Active',
        '2026002.jpg',
      ],
    ];
    exportRowsToExcel('Student_Import_Template', 'Students', headers, sampleRows);
    onNotice(
      tr(
        lang,
        'স্যাম্পল এক্সেল টেমপ্লেট ডাউনলোড হয়েছে। এখানে তথ্য ও ছবির ফাইল নাম বসিয়ে আপলোড করুন।',
        'Sample Excel template downloaded. Fill student rows and import directly.'
      )
    );
  };

  const handleExportStudents = (format: 'xlsx' | 'csv') => {
    const headers = [
      'Student ID', 'Admission No', 'Name (English)', 'Name (Bangla)', 'Class', 'Section', 'Shift', 'Version', 'Group', 'Roll',
      'Father Name', 'Mother Name', 'Guardian Phone', 'Date of Birth', 'Gender', 'Religion', 'Blood Group', 'Birth Reg No', 'Status', 'Academic Year',
    ];
    const rows = filteredStudents.map(s => [
      s.studentId, s.admissionNo, s.nameEn, s.nameBn, s.className, s.sectionName, s.shift || 'Morning', s.version || 'Bangla', s.group || 'General', s.rollNumber,
      s.fatherName, s.motherName, s.guardianPhone, s.dob || '', s.gender, s.religion || '', s.bloodGroup || '', s.birthRegNo || '', s.status, s.academicYear,
    ]);
    if (format === 'csv') exportRowsToCsv(`Students_${academicYear}`, headers, rows);
    else exportRowsToExcel(`Students_${academicYear}`, 'Students', headers, rows);
  };

  return (
    <div className="space-y-5">
      {/* Hidden input for instant single-row student photo upload */}
      <input
        ref={quickPhotoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0];
          if (f) void handleQuickPhotoFile(f);
          e.currentTarget.value = '';
        }}
      />

      {/* Header & Primary Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-[#145343] dark:text-emerald-400" />
            <span>{tr(lang, 'শিক্ষার্থী ব্যবস্থাপনা ও ডাটাবেস', 'Student Management Database')}</span>
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400">
            {tr(
              lang,
              `মোট প্রদর্শিত: ${formatNum(filteredStudents.length, lang)} জন · ছবি সংযুক্ত: ${formatNum(photoCoverage.withPhoto, lang)}/${formatNum(photoCoverage.total, lang)} জন`,
              `Showing ${filteredStudents.length} students · Photos uploaded: ${photoCoverage.withPhoto}/${photoCoverage.total}`
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={handleDownloadSampleTemplate}
            className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-stone-50 font-semibold text-stone-700 dark:text-slate-200 flex items-center gap-1.5"
            title={tr(lang, 'নমুনা এক্সেল ফাইল ডাউনলোড করুন', 'Download Sample Student Import Excel Template')}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>{tr(lang, 'স্যাম্পল এক্সেল', 'Sample Excel')}</span>
          </button>

          <label className="px-3 py-2 rounded-lg border border-emerald-600/40 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 cursor-pointer font-bold text-[#145343] dark:text-emerald-300 flex items-center gap-1.5">
            <Upload className="w-3.5 h-3.5" />
            <span>{tr(lang, 'Excel/CSV ইমপোর্ট', 'Import Excel')}</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) void handleBulkFile(f);
                e.currentTarget.value = '';
              }}
            />
          </label>

          <button
            type="button"
            onClick={() => {
              setBulkPhotoClassScope(filterClass);
              setBulkPhotoSectionScope(filterSection);
              setIsBulkPhotoOpen(true);
            }}
            className="px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/70 font-bold text-amber-900 dark:text-amber-300 flex items-center gap-1.5"
          >
            <Images className="w-3.5 h-3.5" />
            <span>{tr(lang, 'একাধিক ছবি আপলোড', 'Upload Photos (Bulk)')}</span>
          </button>

          <button
            type="button"
            onClick={() => handleExportStudents('xlsx')}
            className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-stone-50 font-semibold text-stone-700 dark:text-slate-200 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>

          <button
            type="button"
            onClick={() => handleExportStudents('csv')}
            className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-stone-50 font-semibold text-stone-700 dark:text-slate-200 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const selectedList = filteredStudents.filter(s => selectedIds.has(s.id));
              if (selectedList.length === 1) {
                setQrModalState({ open: true, student: selectedList[0], mode: 'single' });
              } else {
                setQrModalState({
                  open: true,
                  student: selectedList[0] || filteredStudents[0] || null,
                  mode: (selectedList.length || filteredStudents.length) > 1 ? 'batch' : 'single',
                });
              }
            }}
            disabled={filteredStudents.length === 0}
            className="px-3 py-2 rounded-lg border border-[#bfd5cc] dark:border-emerald-800/80 bg-[#eef5f2] dark:bg-emerald-950/50 hover:bg-[#e1efe9] disabled:opacity-50 font-semibold text-[#145343] dark:text-emerald-300 flex items-center gap-1.5"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>
              {selectedIds.size > 0
                ? tr(lang, `QR কোড (${formatNum(selectedIds.size, lang)})`, `Generate QR (${selectedIds.size})`)
                : tr(lang, 'শিক্ষার্থী QR কোড', 'Generate Student QR')}
            </span>
          </button>

          {onOpenSmartQrScanner && (
            <button
              type="button"
              onClick={onOpenSmartQrScanner}
              className="px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold flex items-center gap-1.5"
            >
              <ScanLine className="w-3.5 h-3.5" />
              <span>{tr(lang, 'স্মার্ট QR স্ক্যানার', 'Smart QR Scanner')}</span>
            </button>
          )}

          {/* Undo / Redo Segmented Control */}
          <div className="inline-flex items-center rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5">
            <button
              type="button"
              disabled={historyBusy || undoStack.length === 0}
              onClick={() => void handleUndo()}
              title={
                undoStack.length > 0
                  ? `${tr(lang, 'পূর্বাবস্থায় ফিরুন (Ctrl+Z)', 'Undo (Ctrl+Z)')}: ${
                      lang === 'bn'
                        ? undoStack[undoStack.length - 1].labelBn
                        : undoStack[undoStack.length - 1].labelEn
                    }`
                  : tr(lang, 'পূর্বাবস্থায় ফেরানোর কোনো কাজ নেই', 'Nothing to undo')
              }
              className="px-2.5 py-1.5 rounded-md font-semibold text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none flex items-center gap-1 whitespace-nowrap"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>{tr(lang, 'Undo', 'Undo')}</span>
              {undoStack.length > 0 && (
                <span className="font-mono text-[10px] text-stone-400">({undoStack.length})</span>
              )}
            </button>
            <div className="w-px h-4 bg-stone-200 dark:bg-slate-700" />
            <button
              type="button"
              disabled={historyBusy || redoStack.length === 0}
              onClick={() => void handleRedo()}
              title={
                redoStack.length > 0
                  ? `${tr(lang, 'পুনরায় করুন (Ctrl+Y)', 'Redo (Ctrl+Y)')}: ${
                      lang === 'bn'
                        ? redoStack[redoStack.length - 1].labelBn
                        : redoStack[redoStack.length - 1].labelEn
                    }`
                  : tr(lang, 'পুনরায় করার কিছু নেই', 'Nothing to redo')
              }
              className="px-2.5 py-1.5 rounded-md font-semibold text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none flex items-center gap-1 whitespace-nowrap"
            >
              <Redo2 className="w-3.5 h-3.5" />
              <span>{tr(lang, 'Redo', 'Redo')}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setEditingId(null);
              setForm(EMPTY_STUDENT(academicYear, classes[0]?.name || 'Play', classes[0]?.sections[0]?.name || 'A'));
              setIsFormOpen(true);
            }}
            className="px-3.5 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>{tr(lang, 'নতুন ভর্তি (New Admission)', 'New Admission')}</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-3 flex flex-wrap items-center gap-3 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-stone-400" />
          <input
            type="text"
            placeholder={tr(lang, 'নাম, রোল, আইডি বা ফোন দিয়ে খুঁজুন...', 'Search by name, roll, ID, or phone...')}
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-900 text-stone-900 dark:text-white"
          />
        </div>
        <select
          value={filterClass}
          onChange={e => {
            setFilterClass(e.target.value);
            setFilterSection('All');
          }}
          className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-800 dark:text-white"
        >
          <option value="All">{tr(lang, 'সকল শ্রেণি', 'All Classes')}</option>
          {classes.map(c => (
            <option key={c.id} value={c.name}>{c.name}</option>
          ))}
        </select>
        <select
          value={filterSection}
          onChange={e => setFilterSection(e.target.value)}
          className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-800 dark:text-white"
        >
          <option value="All">{tr(lang, 'সকল সেকশন', 'All Sections')}</option>
          {(classes.find(c => c.name === filterClass)?.sections || []).map(sec => (
            <option key={sec.id} value={sec.name}>{sec.name}</option>
          ))}
        </select>
        <select
          value={filterStatus}
          onChange={e => setFilterStatus(e.target.value)}
          className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-800 dark:text-white"
        >
          <option value="Active">Active</option>
          <option value="Transferred">Transferred</option>
          <option value="Graduated">Graduated</option>
          <option value="Inactive">Inactive</option>
          <option value="All">{tr(lang, 'সকল অবস্থা', 'All Status')}</option>
        </select>

        {filteredStudents.length > 0 && (
          <button
            type="button"
            onClick={() => {
              if (selectedIds.size === filteredStudents.length) {
                setSelectedIds(new Set());
              } else {
                setSelectedIds(new Set(filteredStudents.map(s => s.id)));
              }
            }}
            className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-900 hover:bg-stone-100 dark:hover:bg-slate-800 font-semibold text-stone-700 dark:text-slate-200 whitespace-nowrap"
          >
            {selectedIds.size === filteredStudents.length
              ? tr(lang, 'নির্বাচন বাতিল', 'Unselect All')
              : tr(
                  lang,
                  `সব নির্বাচন (${formatNum(filteredStudents.length, lang)})`,
                  `Select All (${filteredStudents.length})`
                )}
          </button>
        )}

        {/* Table vs Photo Gallery View Toggle */}
        <div className="inline-flex items-center rounded-lg border border-stone-200 dark:border-slate-700 bg-[#f7f5f0] dark:bg-slate-900 p-0.5 ml-auto">
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`px-3 py-1.5 rounded-md font-semibold flex items-center gap-1.5 transition ${
              viewMode === 'table'
                ? 'bg-[#145343] text-white shadow-sm'
                : 'text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span>{tr(lang, 'তালিকা ভিউ', 'Table View')}</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('gallery')}
            className={`px-3 py-1.5 rounded-md font-semibold flex items-center gap-1.5 transition ${
              viewMode === 'gallery'
                ? 'bg-[#145343] text-white shadow-sm'
                : 'text-stone-600 dark:text-slate-300 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>{tr(lang, 'ছবি গ্যালারি', 'Photo Gallery')}</span>
            <span
              className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                viewMode === 'gallery'
                  ? 'bg-white/20 text-white'
                  : 'bg-emerald-100 dark:bg-emerald-950 text-[#145343] dark:text-emerald-300'
              }`}
            >
              {formatNum(photoCoverage.withPhoto, lang)}/{formatNum(photoCoverage.total, lang)}
            </span>
          </button>
        </div>
      </div>

      {/* Bulk Selection Action Bar */}
      {selectedIds.size > 0 && (
        <div className="rounded-xl border border-[#bfd5cc] dark:border-emerald-800/70 bg-[#eef5f2] dark:bg-emerald-950/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="font-bold text-[#145343] dark:text-emerald-300 flex items-center gap-2 tabular-nums">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {tr(
                lang,
                `${formatNum(selectedIds.size, lang)} জন শিক্ষার্থী নির্বাচিত হয়েছে — একসাথে শ্রেণি পরিবর্তন, প্রমোশন বা মুছে ফেলুন`,
                `${selectedIds.size} student(s) selected — change class, promote, or delete in bulk`
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openMoveClassModal}
              className="px-3 py-1.5 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              <span>{tr(lang, 'শ্রেণি/সেকশন ঠিক করুন', 'Fix / Move Class')}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsPromoteOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              <span>{tr(lang, 'প্রমোশন', 'Promote')}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsBulkDeleteOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{tr(lang, 'একসাথে মুছুন', 'Delete Selected')}</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-700 dark:text-slate-200 font-semibold whitespace-nowrap"
            >
              {tr(lang, 'বাতিল', 'Clear')}
            </button>
          </div>
        </div>
      )}

      {/* Table or Photo Gallery View */}
      {viewMode === 'table' ? (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-stone-50 dark:bg-slate-900/70 border-b border-stone-200 dark:border-slate-800 text-stone-600 dark:text-slate-300">
                  <th className="p-3 w-8">
                    <input
                      type="checkbox"
                      checked={filteredStudents.length > 0 && selectedIds.size === filteredStudents.length}
                      onChange={e => {
                        if (e.target.checked) setSelectedIds(new Set(filteredStudents.map(s => s.id)));
                        else setSelectedIds(new Set());
                      }}
                    />
                  </th>
                  <th className="p-3">{tr(lang, 'রোল / আইডি', 'Roll / ID')}</th>
                  <th className="p-3">{tr(lang, 'শিক্ষার্থীর নাম ও ছবি', 'Student Name & Photo')}</th>
                  <th className="p-3">{tr(lang, 'শ্রেণি ও সেকশন', 'Class & Section')}</th>
                  <th className="p-3">{tr(lang, 'অভিভাবক ও ফোন', 'Guardian & Phone')}</th>
                  <th className="p-3">{tr(lang, 'অবস্থা', 'Status')}</th>
                  <th className="p-3 text-right">{tr(lang, 'কার্যক্রম', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                {filteredStudents.map(stu => (
                  <tr key={stu.id} className="hover:bg-stone-50/70 dark:hover:bg-slate-800/40">
                    <td className="p-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(stu.id)}
                        onChange={e => {
                          const next = new Set(selectedIds);
                          if (e.target.checked) next.add(stu.id);
                          else next.delete(stu.id);
                          setSelectedIds(next);
                        }}
                      />
                    </td>
                    <td className="p-3 font-mono tabular-nums">
                      <div className="font-bold text-stone-900 dark:text-white">#{formatNum(stu.rollNumber || '-', lang)}</div>
                      <div className="text-[11px] text-stone-500">{stu.studentId}</div>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setQuickPhotoTarget(stu);
                            quickPhotoInputRef.current?.click();
                          }}
                          title={tr(lang, 'ক্লিক করে ছবি আপলোড / পরিবর্তন করুন', 'Click to upload or update photo')}
                          className="relative group shrink-0"
                        >
                          {stu.photoDataUrl ? (
                            <img
                              src={stu.photoDataUrl}
                              alt={stu.nameEn}
                              className="w-9 h-9 rounded-full object-cover object-top border border-stone-200 dark:border-slate-700"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-full bg-[#eef5f2] dark:bg-emerald-950 text-[#145343] dark:text-emerald-300 flex items-center justify-center font-bold border border-dashed border-emerald-400">
                              {(stu.nameEn || stu.nameBn || 'S')[0]}
                            </div>
                          )}
                          <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#145343] text-white flex items-center justify-center shadow opacity-90 group-hover:opacity-100">
                            <Camera className="w-2.5 h-2.5" />
                          </span>
                        </button>
                        <div>
                          <div className="font-semibold text-stone-900 dark:text-white">{lang === 'bn' ? stu.nameBn || stu.nameEn : stu.nameEn}</div>
                          <div className="text-[11px] text-stone-500">{lang === 'bn' ? stu.nameEn : stu.nameBn}</div>
                        </div>
                      </div>
                    </td>
                    <td className="p-3">
                      <div>
                        <span className="font-semibold text-stone-800 dark:text-slate-200">{stu.className}</span>
                        <span className="text-stone-400 mx-1">·</span>
                        <span className="text-stone-600 dark:text-slate-400">{stu.sectionName}</span>
                      </div>
                      {(stu.shift || stu.version || (stu.group && stu.group !== 'General')) && (
                        <div className="text-[11px] text-stone-500">
                          {[stu.shift, stu.version, stu.group && stu.group !== 'General' ? stu.group : ''].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="text-stone-800 dark:text-slate-200">{stu.fatherName || stu.guardianName || '-'}</div>
                      <div className="text-[11px] font-mono text-stone-500">{stu.guardianPhone || '-'}</div>
                    </td>
                    <td className="p-3">
                      <span className={`font-semibold ${stu.status === 'Active' ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700'}`}>
                        {stu.status}
                      </span>
                    </td>
                    <td className="p-3 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={() => {
                          setQuickPhotoTarget(stu);
                          quickPhotoInputRef.current?.click();
                        }}
                        className="p-1.5 rounded-md hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-700 dark:text-amber-400"
                        title={tr(lang, 'ছবি আপলোড করুন', 'Upload Photo')}
                      >
                        <ImagePlus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setQrModalState({ open: true, student: stu, mode: 'single' })}
                        className="p-1.5 rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-[#145343] dark:text-emerald-400"
                        title={tr(lang, 'QR কোড তৈরি করুন', 'Generate Student QR Code')}
                      >
                        <QrCode className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setProfileStudent(stu)}
                        className="p-1.5 rounded-md hover:bg-stone-100 dark:hover:bg-slate-800 text-stone-600 dark:text-slate-300"
                        title={tr(lang, 'প্রোফাইল দেখুন', 'View Profile')}
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(stu.id);
                          setForm({ ...stu });
                          setIsFormOpen(true);
                        }}
                        className="p-1.5 rounded-md hover:bg-stone-100 dark:hover:bg-slate-800 text-[#145343] dark:text-emerald-400"
                        title={tr(lang, 'সম্পাদনা', 'Edit')}
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(stu)}
                        className="p-1.5 rounded-md hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600"
                        title={tr(lang, 'মুছে ফেলুন', 'Delete')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredStudents.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-stone-500 dark:text-slate-400">
                      {tr(
                        lang,
                        'কোনো শিক্ষার্থী পাওয়া যায়নি। "নতুন ভর্তি" বাটনে ক্লিক করে শিক্ষার্থী যুক্ত করুন অথবা Excel ইমপোর্ট করুন।',
                        'No students found. Click "New Admission" or import from Excel/CSV.'
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Gallery Summary & ID/Admit Card Photo Readiness Bar */}
          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs">
            <div className="space-y-1.5 flex-1 max-w-xl">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-stone-900 dark:text-white flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                  <span>
                    {tr(
                      lang,
                      'আইডি কার্ড ও এডমিট কার্ড ছবির প্রস্তুতি প্রিভিউ',
                      'ID Card & Admit Card Photo Readiness Gallery'
                    )}
                  </span>
                </span>
                <span className="font-mono font-bold text-[#145343] dark:text-emerald-400">
                  {photoCoverage.total > 0
                    ? `${Math.round((photoCoverage.withPhoto / photoCoverage.total) * 100)}%`
                    : '0%'}
                </span>
              </div>
              <div className="h-2 rounded-full bg-stone-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-[#145343] dark:bg-emerald-500 transition-all duration-300"
                  style={{
                    width: `${
                      photoCoverage.total > 0
                        ? Math.round((photoCoverage.withPhoto / photoCoverage.total) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
              <p className="text-[11px] text-stone-500 dark:text-slate-400">
                {tr(
                  lang,
                  'যেকোনো ছবিতে ক্লিক করে আইডি কার্ড ও এডমিট কার্ডে কেমন দেখাবে তা প্রিভিউ করুন অথবা সরাসরি নতুন ছবি আপলোড/পরিবর্তন করুন।',
                  'Click any portrait to preview how it frames on ID Cards & Admit Cards, or upload/replace photos directly.'
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => setPhotoFilter('all')}
                  className={`px-2.5 py-1.5 rounded-md font-semibold ${
                    photoFilter === 'all'
                      ? 'bg-white dark:bg-slate-800 text-stone-900 dark:text-white shadow-sm'
                      : 'text-stone-500 dark:text-slate-400'
                  }`}
                >
                  {tr(lang, `সব (${formatNum(photoCoverage.total, lang)})`, `All (${photoCoverage.total})`)}
                </button>
                <button
                  type="button"
                  onClick={() => setPhotoFilter('with_photo')}
                  className={`px-2.5 py-1.5 rounded-md font-semibold ${
                    photoFilter === 'with_photo'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {tr(lang, `ছবি আছে (${formatNum(photoCoverage.withPhoto, lang)})`, `Uploaded (${photoCoverage.withPhoto})`)}
                </button>
                <button
                  type="button"
                  onClick={() => setPhotoFilter('missing_photo')}
                  className={`px-2.5 py-1.5 rounded-md font-semibold ${
                    photoFilter === 'missing_photo'
                      ? 'bg-amber-600 text-white shadow-sm'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {tr(lang, `ছবি নেই (${formatNum(photoCoverage.missing, lang)})`, `Missing (${photoCoverage.missing})`)}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setBulkPhotoClassScope(filterClass);
                  setBulkPhotoSectionScope(filterSection);
                  setIsBulkPhotoOpen(true);
                }}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold flex items-center gap-1.5"
              >
                <Images className="w-3.5 h-3.5" />
                <span>{tr(lang, 'একসাথে ছবি আপলোড', 'Bulk Upload')}</span>
              </button>
            </div>
          </div>

          {/* Portrait Photo Grid */}
          {galleryStudents.length === 0 ? (
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-[#141a20] p-10 text-center space-y-2 text-xs text-stone-500 dark:text-slate-400">
              <Images className="w-10 h-10 mx-auto text-stone-300 dark:text-slate-600" />
              <div className="font-semibold text-stone-700 dark:text-slate-200">
                {tr(
                  lang,
                  'এই ফিল্টারে কোনো শিক্ষার্থী পাওয়া যায়নি।',
                  'No students match the selected photo filter.'
                )}
              </div>
              {photoFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setPhotoFilter('all')}
                  className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold text-stone-700 dark:text-slate-200"
                >
                  {tr(lang, 'সব শিক্ষার্থী দেখুন', 'Show All Students')}
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
              {galleryStudents.map(stu => {
                const isSelected = selectedIds.has(stu.id);
                return (
                  <div
                    key={stu.id}
                    className={`rounded-xl border bg-white dark:bg-[#141a20] overflow-hidden flex flex-col transition shadow-xs hover:shadow-md ${
                      isSelected
                        ? 'border-[#145343] ring-2 ring-[#145343]/20 dark:border-emerald-500'
                        : 'border-stone-200 dark:border-slate-800'
                    }`}
                  >
                    {/* Portrait Frame (matches ID Card / Admit Card 4:5 crop) */}
                    <div className="relative aspect-[4/5] bg-stone-100 dark:bg-slate-900 group overflow-hidden">
                      {stu.photoDataUrl ? (
                        <button
                          type="button"
                          onClick={() => setLightboxStudentId(stu.id)}
                          className="w-full h-full block text-left"
                          title={tr(lang, 'আইডি ও এডমিট কার্ড প্রিভিউ দেখুন', 'Preview photo for ID Card & Admit Card')}
                        >
                          <img
                            src={stu.photoDataUrl}
                            alt={stu.nameEn}
                            className="w-full h-full object-cover object-top transition duration-200 group-hover:scale-[1.03]"
                          />
                          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/35 transition flex items-center justify-center opacity-0 group-hover:opacity-100">
                            <span className="px-2.5 py-1 rounded-lg bg-white/95 text-stone-900 text-[11px] font-bold flex items-center gap-1 shadow">
                              <ZoomIn className="w-3.5 h-3.5 text-[#145343]" />
                              <span>{tr(lang, 'কার্ড প্রিভিউ', 'Card Preview')}</span>
                            </span>
                          </div>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setQuickPhotoTarget(stu);
                            quickPhotoInputRef.current?.click();
                          }}
                          className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 text-stone-400 dark:text-slate-500 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20 hover:text-[#145343] dark:hover:text-emerald-300 transition"
                        >
                          <div className="w-12 h-12 rounded-full border-2 border-dashed border-stone-300 dark:border-slate-700 flex items-center justify-center text-base font-bold">
                            {(stu.nameEn || stu.nameBn || 'S')[0]}
                          </div>
                          <span className="text-[11px] font-semibold text-center flex items-center gap-1">
                            <ImagePlus className="w-3.5 h-3.5" />
                            <span>{tr(lang, 'ছবি আপলোড', 'Upload Photo')}</span>
                          </span>
                        </button>
                      )}

                      {/* Top Overlay: Checkbox + Roll */}
                      <div className="absolute top-2 left-2 right-2 flex items-center justify-between pointer-events-none">
                        <label className="pointer-events-auto w-5 h-5 rounded bg-white/90 dark:bg-slate-900/90 border border-stone-300 dark:border-slate-700 flex items-center justify-center shadow-xs cursor-pointer">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={e => {
                              const next = new Set(selectedIds);
                              if (e.target.checked) next.add(stu.id);
                              else next.delete(stu.id);
                              setSelectedIds(next);
                            }}
                            className="w-3.5 h-3.5"
                          />
                        </label>
                        <span className="px-1.5 py-0.5 rounded bg-stone-900/75 text-white font-mono text-[10px] font-bold">
                          #{formatNum(stu.rollNumber || '-', lang)}
                        </span>
                      </div>

                      {/* Bottom Status Tag */}
                      <div className="absolute bottom-2 left-2 pointer-events-none">
                        {stu.photoDataUrl ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-600/90 text-white text-[10px] font-bold inline-flex items-center gap-1 shadow-xs">
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            <span>{tr(lang, 'প্রস্তুত', 'Ready')}</span>
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-amber-600/90 text-white text-[10px] font-bold shadow-xs">
                            {tr(lang, 'ছবি নেই', 'Missing')}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Student Info */}
                    <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between text-xs">
                      <div>
                        <div className="font-bold text-stone-900 dark:text-white truncate" title={stu.nameEn || stu.nameBn}>
                          {lang === 'bn' ? stu.nameBn || stu.nameEn : stu.nameEn}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-slate-400 truncate">
                          {stu.className} · {stu.sectionName}
                        </div>
                        <div className="text-[10px] font-mono text-stone-400 dark:text-slate-500 truncate">
                          ID: {stu.studentId}
                        </div>
                      </div>

                      {/* Card Footer Actions */}
                      <div className="pt-2 mt-1 border-t border-stone-100 dark:border-slate-800 flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setQuickPhotoTarget(stu);
                            quickPhotoInputRef.current?.click();
                          }}
                          className="px-2 py-1 rounded-md bg-[#eef5f2] dark:bg-emerald-950/60 hover:bg-[#dfeee8] text-[#145343] dark:text-emerald-300 font-semibold text-[11px] flex items-center gap-1"
                          title={stu.photoDataUrl ? tr(lang, 'ছবি পরিবর্তন করুন', 'Replace Photo') : tr(lang, 'ছবি আপলোড করুন', 'Upload Photo')}
                        >
                          <Camera className="w-3 h-3" />
                          <span>{stu.photoDataUrl ? tr(lang, 'পরিবর্তন', 'Replace') : tr(lang, 'আপলোড', 'Upload')}</span>
                        </button>

                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => setLightboxStudentId(stu.id)}
                            className="p-1 rounded hover:bg-stone-100 dark:hover:bg-slate-800 text-stone-600 dark:text-slate-300"
                            title={tr(lang, 'আইডি/এডমিট কার্ড প্রিভিউ', 'Preview ID & Admit Card')}
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setQrModalState({ open: true, student: stu, mode: 'single' })}
                            className="p-1 rounded hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-[#145343] dark:text-emerald-400"
                            title={tr(lang, 'QR কোড', 'Student QR Code')}
                          >
                            <QrCode className="w-3.5 h-3.5" />
                          </button>
                          {stu.photoDataUrl && (
                            <button
                              type="button"
                              onClick={() => void handleRemoveStudentPhoto(stu)}
                              className="p-1 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600"
                              title={tr(lang, 'ছবি মুছুন', 'Remove Photo')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Admission / Edit Modal */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveStudent}
            className="bg-white dark:bg-[#141a20] rounded-2xl border border-stone-200 dark:border-slate-800 w-full max-w-3xl max-h-[90vh] overflow-y-auto p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-stone-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-stone-900 dark:text-white">
                {editingId ? tr(lang, 'শিক্ষার্থীর তথ্য হালনাগাদ', 'Edit Student') : tr(lang, 'নতুন শিক্ষার্থী ভর্তি ফরম', 'New Student Admission')}
              </h3>
              <button type="button" onClick={() => setIsFormOpen(false)} className="p-1 rounded hover:bg-stone-100">
                <X className="w-4 h-4" />
              </button>
            </div>

            {duplicateWarning && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{duplicateWarning}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'শিক্ষার্থী আইডি', 'Student ID')}</label>
                <input type="text" required value={form.studentId || ''} onChange={e => setForm({ ...form, studentId: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'ভর্তি নম্বর', 'Admission No')}</label>
                <input type="text" required value={form.admissionNo || ''} onChange={e => setForm({ ...form, admissionNo: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'রেজিস্ট্রেশন নং (ঐচ্ছিক)', 'Registration No')}</label>
                <input type="text" value={form.registrationNo || ''} onChange={e => setForm({ ...form, registrationNo: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'নাম (বাংলা)', 'Name (Bangla)')}</label>
                <input type="text" value={form.nameBn || ''} onChange={e => setForm({ ...form, nameBn: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'নাম (ইংরেজি) *', 'Name (English) *')}</label>
                <input type="text" required value={form.nameEn || ''} onChange={e => setForm({ ...form, nameEn: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'রোল নম্বর', 'Roll Number')}</label>
                <input type="text" value={form.rollNumber || ''} onChange={e => setForm({ ...form, rollNumber: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'শ্রেণি *', 'Class *')}</label>
                <select
                  value={form.className || ''}
                  onChange={e => {
                    const cls = classes.find(c => c.name === e.target.value);
                    setForm({ ...form, className: e.target.value, sectionName: cls?.sections[0]?.name || 'A' });
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {classes.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'সেকশন *', 'Section *')}</label>
                <select
                  value={form.sectionName || ''}
                  onChange={e => setForm({ ...form, sectionName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {(selectedClassObj?.sections || [{ id: 'a', name: 'A' }]).map(s => (
                    <option key={s.id} value={s.name}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'শিফট (Shift)', 'Shift')}</label>
                <select
                  value={form.shift || 'Morning'}
                  onChange={e => setForm({ ...form, shift: e.target.value as StudentRecord['shift'] })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="Morning">{tr(lang, 'প্রভাতী (Morning)', 'Morning')}</option>
                  <option value="Day">{tr(lang, 'দিবা (Day)', 'Day')}</option>
                  <option value="Full Day">{tr(lang, 'পূর্ণ দিবস (Full Day)', 'Full Day')}</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'ভার্সন (Version)', 'Version')}</label>
                <select
                  value={form.version || 'Bangla'}
                  onChange={e => setForm({ ...form, version: e.target.value as StudentRecord['version'] })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="Bangla">{tr(lang, 'বাংলা মাধ্যম (Bangla)', 'Bangla Medium')}</option>
                  <option value="English Version">{tr(lang, 'ইংলিশ ভার্সন (English Version)', 'English Version')}</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'বিভাগ (Group - ৯ম/১০ম)', 'Group (Class 9–10)')}</label>
                <select
                  value={form.group || 'General'}
                  onChange={e => setForm({ ...form, group: e.target.value as StudentRecord['group'] })}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="General">{tr(lang, 'সাধারণ (General)', 'General')}</option>
                  <option value="Science">{tr(lang, 'বিজ্ঞান (Science)', 'Science')}</option>
                  <option value="Business Studies">{tr(lang, 'ব্যবসায় শিক্ষা (Commerce)', 'Business Studies')}</option>
                  <option value="Humanities">{tr(lang, 'মানবিক (Humanities)', 'Humanities')}</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'শিক্ষাবর্ষ', 'Academic Year')}</label>
                <input type="text" value={form.academicYear || ''} onChange={e => setForm({ ...form, academicYear: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'পিতার নাম', "Father's Name")}</label>
                <input type="text" value={form.fatherName || ''} onChange={e => setForm({ ...form, fatherName: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'মাতার নাম', "Mother's Name")}</label>
                <input type="text" value={form.motherName || ''} onChange={e => setForm({ ...form, motherName: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'অভিভাবকের মোবাইল', 'Guardian Phone')}</label>
                <input type="text" value={form.guardianPhone || ''} onChange={e => setForm({ ...form, guardianPhone: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'জন্ম তারিখ', 'Date of Birth')}</label>
                <input type="date" value={form.dob || ''} onChange={e => setForm({ ...form, dob: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'জন্ম নিবন্ধন নং (১৭ ডিজিট)', 'Birth Reg No (17-digit)')}</label>
                <input type="text" value={form.birthRegNo || ''} onChange={e => setForm({ ...form, birthRegNo: e.target.value })} placeholder="17-digit BRN" className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'লিঙ্গ', 'Gender')}</label>
                <select value={form.gender || 'Male'} onChange={e => setForm({ ...form, gender: e.target.value as 'Male' | 'Female' | 'Other' })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                  <option value="Male">Male / ছেলে</option>
                  <option value="Female">Female / মেয়ে</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'ধর্ম (Religion)', 'Religion')}</label>
                <select value={form.religion || 'Islam'} onChange={e => setForm({ ...form, religion: e.target.value as StudentRecord['religion'] })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                  <option value="Islam">{tr(lang, 'ইসলাম (Islam)', 'Islam')}</option>
                  <option value="Hinduism">{tr(lang, 'হিন্দু (Hinduism)', 'Hinduism')}</option>
                  <option value="Christianity">{tr(lang, 'খ্রিস্টান (Christianity)', 'Christianity')}</option>
                  <option value="Buddhism">{tr(lang, 'বৌদ্ধ (Buddhism)', 'Buddhism')}</option>
                  <option value="Other">{tr(lang, 'অন্যান্য (Other)', 'Other')}</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'রক্তের গ্রুপ', 'Blood Group')}</label>
                <input type="text" placeholder="e.g. B+" value={form.bloodGroup || ''} onChange={e => setForm({ ...form, bloodGroup: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'ভর্তির তারিখ', 'Admission Date')}</label>
                <input type="date" value={form.admissionDate || ''} onChange={e => setForm({ ...form, admissionDate: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'পূর্ববর্তী বিদ্যালয়', 'Previous School')}</label>
                <input type="text" value={form.previousSchool || ''} onChange={e => setForm({ ...form, previousSchool: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'অবস্থা', 'Status')}</label>
                <select value={form.status || 'Active'} onChange={e => setForm({ ...form, status: e.target.value as StudentStatus })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                  <option value="Active">Active</option>
                  <option value="Transferred">Transferred</option>
                  <option value="Graduated">Graduated</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'বর্তমান ঠিকানা', 'Present Address')}</label>
                <input type="text" value={form.presentAddress || ''} onChange={e => setForm({ ...form, presentAddress: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'স্থায়ী ঠিকানা', 'Permanent Address')}</label>
                <input type="text" value={form.permanentAddress || ''} onChange={e => setForm({ ...form, permanentAddress: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900" />
              </div>

              {/* Student Photo Upload with Preview */}
              <div className="rounded-xl border border-stone-200 dark:border-slate-700 p-3 flex items-center gap-3 bg-stone-50/70 dark:bg-slate-900/50">
                <div className="w-16 h-20 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                  {form.photoDataUrl ? (
                    <img src={form.photoDataUrl} alt="Student Preview" className="w-full h-full object-cover object-top" />
                  ) : (
                    <Camera className="w-5 h-5 text-stone-400" />
                  )}
                </div>
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="font-semibold text-stone-800 dark:text-slate-200">
                    {tr(lang, 'শিক্ষার্থীর ছবি (Admit / Result / ID Card)', 'Student Photograph')}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="px-2.5 py-1 rounded bg-[#145343] text-white font-semibold cursor-pointer inline-flex items-center gap-1">
                      <Upload className="w-3 h-3" />
                      <span>{tr(lang, 'ছবি নির্বাচন', 'Choose Photo')}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={e => {
                          const f = e.target.files?.[0];
                          if (f) void handlePhotoUpload(f, 'photoDataUrl');
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>
                    {form.photoDataUrl && (
                      <button
                        type="button"
                        onClick={() => setForm(prev => ({ ...prev, photoDataUrl: undefined, photoFileName: undefined }))}
                        className="px-2 py-1 rounded border border-rose-300 text-rose-600 font-semibold"
                      >
                        {tr(lang, 'মুছুন', 'Remove')}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Guardian Photo Upload with Preview */}
              <div className="rounded-xl border border-stone-200 dark:border-slate-700 p-3 flex items-center gap-3 bg-stone-50/70 dark:bg-slate-900/50">
                <div className="w-16 h-20 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                  {form.guardianPhotoDataUrl ? (
                    <img src={form.guardianPhotoDataUrl} alt="Guardian Preview" className="w-full h-full object-cover object-top" />
                  ) : (
                    <Camera className="w-5 h-5 text-stone-400" />
                  )}
                </div>
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="font-semibold text-stone-800 dark:text-slate-200">
                    {tr(lang, 'অভিভাবকের ছবি (ঐচ্ছিক)', 'Guardian Photograph (Optional)')}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="px-2.5 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-semibold cursor-pointer inline-flex items-center gap-1">
                      <Upload className="w-3 h-3" />
                      <span>{tr(lang, 'ছবি নির্বাচন', 'Choose Photo')}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={e => {
                          const f = e.target.files?.[0];
                          if (f) void handlePhotoUpload(f, 'guardianPhotoDataUrl');
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>
                    {form.guardianPhotoDataUrl && (
                      <button
                        type="button"
                        onClick={() => setForm(prev => ({ ...prev, guardianPhotoDataUrl: undefined }))}
                        className="px-2 py-1 rounded border border-rose-300 text-rose-600 font-semibold"
                      >
                        {tr(lang, 'মুছুন', 'Remove')}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-stone-200 dark:border-slate-800">
              <button type="button" onClick={() => setIsFormOpen(false)} className="px-4 py-2 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold">
                {tr(lang, 'বাতিল', 'Cancel')}
              </button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold">
                {tr(lang, 'সংরক্ষণ করুন', 'Save Student')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Profile Drawer/Modal */}
      {profileStudent && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#141a20] rounded-2xl border border-stone-200 dark:border-slate-800 w-full max-w-lg p-6 space-y-4 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <div className="w-16 h-20 rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-900 overflow-hidden shrink-0 flex items-center justify-center">
                  {profileStudent.photoDataUrl ? (
                    <img src={profileStudent.photoDataUrl} alt={profileStudent.nameEn} className="w-full h-full object-cover object-top" />
                  ) : (
                    <span className="text-lg font-bold text-stone-400">{(profileStudent.nameEn || 'S')[0]}</span>
                  )}
                </div>
                <div>
                  <h3 className="text-base font-bold text-stone-900 dark:text-white">{profileStudent.nameEn}</h3>
                  <div className="text-stone-500">{profileStudent.nameBn}</div>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickPhotoTarget(profileStudent);
                      quickPhotoInputRef.current?.click();
                    }}
                    className="mt-1.5 px-2.5 py-1 rounded bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-[#145343] dark:text-emerald-300 font-semibold inline-flex items-center gap-1"
                  >
                    <Camera className="w-3 h-3" />
                    <span>{tr(lang, 'ছবি আপলোড / পরিবর্তন', 'Upload / Change Photo')}</span>
                  </button>
                </div>
              </div>
              <button type="button" onClick={() => setProfileStudent(null)} className="p-1 rounded hover:bg-stone-100"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-stone-700 dark:text-slate-300">
              <div><strong>ID:</strong> {profileStudent.studentId}</div>
              <div><strong>Adm No:</strong> {profileStudent.admissionNo}</div>
              <div><strong>Class:</strong> {profileStudent.className} · {profileStudent.sectionName}</div>
              <div><strong>Roll:</strong> {profileStudent.rollNumber}</div>
              <div><strong>Shift / Version:</strong> {profileStudent.shift || 'Morning'} · {profileStudent.version || 'Bangla'}</div>
              <div><strong>Group:</strong> {profileStudent.group || 'General'}</div>
              <div><strong>Father:</strong> {profileStudent.fatherName}</div>
              <div><strong>Mother:</strong> {profileStudent.motherName}</div>
              <div><strong>Phone:</strong> {profileStudent.guardianPhone}</div>
              <div><strong>Religion:</strong> {profileStudent.religion || '-'}</div>
              <div><strong>Birth Reg:</strong> <span className="font-mono">{profileStudent.birthRegNo || '-'}</span></div>
              <div><strong>Blood Group:</strong> {profileStudent.bloodGroup || '-'}</div>
            </div>
            <div>
              <div className="font-bold mb-1">{tr(lang, 'একাডেমিক ইতিহাস', 'Academic History')}</div>
              <ul className="space-y-1 text-stone-600 dark:text-slate-400">
                {(profileStudent.academicHistory || []).map((h, i) => (
                  <li key={i} className="border-b border-stone-100 dark:border-slate-800 pb-1">
                    {h.academicYear} · {h.className} ({h.sectionName}) · Roll {h.rollNumber} — {h.remarks}
                  </li>
                ))}
              </ul>
            </div>
            <div className="pt-2 border-t border-stone-200 dark:border-slate-800 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = profileStudent;
                  setProfileStudent(null);
                  setQrModalState({ open: true, student: target, mode: 'single' });
                }}
                className="px-3.5 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center gap-1.5"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>{tr(lang, 'শিক্ষার্থী QR কোড তৈরি', 'Generate Student QR Code')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#141a20] rounded-xl border border-stone-200 dark:border-slate-800 w-full max-w-sm p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-rose-700 dark:text-rose-400">{tr(lang, 'মুছে ফেলার নিশ্চিতকরণ', 'Confirm Deletion')}</h3>
            <p className="text-stone-600 dark:text-slate-300">
              {tr(lang, `আপনি কি নিশ্চিতভাবে "${deleteTarget.nameEn}"-এর তথ্য মুছে ফেলতে চান?`, `Delete student "${deleteTarget.nameEn}" (${deleteTarget.admissionNo})?`)}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeleteTarget(null)} className="px-3 py-1.5 rounded-lg border border-stone-200">
                {tr(lang, 'না', 'Cancel')}
              </button>
              <button type="button" onClick={handleConfirmDelete} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold">
                {tr(lang, 'হ্যাঁ, মুছে ফেলুন', 'Delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk & Per-Student Fix / Move Class Modal */}
      {isMoveClassOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#141a20] rounded-2xl border border-stone-200 dark:border-slate-800 w-full max-w-3xl max-h-[90vh] overflow-y-auto p-6 space-y-4 text-xs">
            <div className="flex items-start justify-between gap-3 border-b border-stone-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                  <ArrowRightLeft className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                  <span>
                    {tr(
                      lang,
                      `${formatNum(selectedIds.size, lang)} জন শিক্ষার্থীর সঠিক শ্রেণি ও সেকশন ঠিক করুন`,
                      `Fix / Move Class & Section (${selectedIds.size} Students)`
                    )}
                  </span>
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                  {tr(
                    lang,
                    'উপরে একবারে সবার শ্রেণি সেট করুন অথবা নিচের তালিকায় প্রতিটি শিক্ষার্থীর পাশে তার সঠিক শ্রেণি নির্বাচন করুন।',
                    'Apply one class/section to all selected students at once, or pick each student’s individual class below.'
                  )}
                </p>
              </div>
              <button type="button" onClick={() => setIsMoveClassOpen(false)} className="p-1 rounded hover:bg-stone-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Quick Bulk Apply Bar */}
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50 dark:bg-slate-900/60 p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-4">
                <label className="block font-semibold text-stone-600 dark:text-slate-400 mb-1">
                  {tr(lang, 'সঠিক শ্রেণি (সবাইকে দিন)', 'Target Class')}
                </label>
                <select
                  value={moveBulkClass}
                  onChange={e => {
                    const cls = classes.find(c => c.name === e.target.value);
                    setMoveBulkClass(e.target.value);
                    setMoveBulkSection(cls?.sections[0]?.name || 'A');
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                >
                  {classes.map(c => (
                    <option key={c.id} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block font-semibold text-stone-600 dark:text-slate-400 mb-1">
                  {tr(lang, 'সঠিক সেকশন', 'Target Section')}
                </label>
                <select
                  value={moveBulkSection}
                  onChange={e => setMoveBulkSection(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {(classes.find(c => c.name === moveBulkClass)?.sections || [{ id: 'a', name: 'A' }]).map(s => (
                    <option key={s.id} value={s.name}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block font-semibold text-stone-600 dark:text-slate-400 mb-1">
                  {tr(lang, 'শিক্ষাবর্ষ', 'Academic Year')}
                </label>
                <select
                  value={moveBulkYearMode}
                  onChange={e => setMoveBulkYearMode(e.target.value as 'keep' | 'set')}
                  className="w-full px-2.5 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="keep">{tr(lang, 'বর্তমান বছর রাখুন', 'Keep Existing Year')}</option>
                  <option value="set">{tr(lang, 'বছর পরিবর্তন করুন', 'Set Academic Year')}</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <button
                  type="button"
                  onClick={handleApplyClassToAllSelected}
                  className="w-full px-3 py-2 rounded-lg border border-[#bfd5cc] dark:border-emerald-800 bg-[#eef5f2] dark:bg-emerald-950/60 hover:bg-[#dfeee8] text-[#145343] dark:text-emerald-300 font-bold whitespace-nowrap"
                >
                  {tr(lang, 'সবাইকে দিন', 'Apply All')}
                </button>
              </div>
              {moveBulkYearMode === 'set' && (
                <div className="sm:col-span-12">
                  <input
                    type="text"
                    value={moveBulkYear}
                    onChange={e => setMoveBulkYear(e.target.value)}
                    placeholder="2026-2027"
                    className="w-full sm:w-48 px-2.5 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                  />
                </div>
              )}
            </div>

            {/* Per-student fine-tune table */}
            <div className="border border-stone-200 dark:border-slate-800 rounded-xl overflow-x-auto max-h-72">
              <table className="w-full text-xs text-left">
                <thead className="bg-stone-50 dark:bg-slate-900 sticky top-0 border-b border-stone-200 dark:border-slate-800 text-stone-500">
                  <tr>
                    <th className="p-2.5">{tr(lang, 'রোল / ID', 'Roll / ID')}</th>
                    <th className="p-2.5">{tr(lang, 'শিক্ষার্থী', 'Student')}</th>
                    <th className="p-2.5">{tr(lang, 'বর্তমান শ্রেণি', 'Current')}</th>
                    <th className="p-2.5">{tr(lang, 'নতুন শ্রেণি', 'New Class')}</th>
                    <th className="p-2.5">{tr(lang, 'নতুন সেকশন', 'New Section')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                  {students
                    .filter(s => selectedIds.has(s.id))
                    .map(stu => {
                      const assigned = movePerStudentMap[stu.id] || {
                        className: stu.className,
                        sectionName: stu.sectionName,
                      };
                      const clsSections =
                        classes.find(c => c.name === assigned.className)?.sections || [{ id: 'a', name: 'A' }];
                      const changed =
                        assigned.className !== stu.className || assigned.sectionName !== stu.sectionName;
                      return (
                        <tr key={stu.id} className={changed ? 'bg-emerald-50/40 dark:bg-emerald-950/20' : ''}>
                          <td className="p-2 font-mono tabular-nums">
                            #{formatNum(stu.rollNumber || '-', lang)} · {stu.studentId}
                          </td>
                          <td className="p-2 font-semibold text-stone-900 dark:text-white">
                            {lang === 'bn' ? stu.nameBn || stu.nameEn : stu.nameEn}
                          </td>
                          <td className="p-2 text-stone-500">
                            {stu.className} ({stu.sectionName})
                          </td>
                          <td className="p-2">
                            <select
                              value={assigned.className}
                              onChange={e => {
                                const clsObj = classes.find(c => c.name === e.target.value);
                                setMovePerStudentMap(prev => ({
                                  ...prev,
                                  [stu.id]: {
                                    className: e.target.value,
                                    sectionName: clsObj?.sections[0]?.name || 'A',
                                  },
                                }));
                              }}
                              className="px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                            >
                              {classes.map(c => (
                                <option key={c.id} value={c.name}>{c.name}</option>
                              ))}
                            </select>
                          </td>
                          <td className="p-2">
                            <select
                              value={assigned.sectionName}
                              onChange={e =>
                                setMovePerStudentMap(prev => ({
                                  ...prev,
                                  [stu.id]: {
                                    ...assigned,
                                    sectionName: e.target.value,
                                  },
                                }))
                              }
                              className="px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                            >
                              {clsSections.map(sec => (
                                <option key={sec.id} value={sec.name}>{sec.name}</option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsMoveClassOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-stone-200 dark:border-slate-700"
              >
                {tr(lang, 'বাতিল', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleCommitMoveClass()}
                className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold"
              >
                {tr(lang, 'পরিবর্তন সংরক্ষণ করুন', 'Save Class Changes')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {isBulkDeleteOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#141a20] rounded-xl border border-stone-200 dark:border-slate-800 w-full max-w-md p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-rose-700 dark:text-rose-400">
              {tr(
                lang,
                `${formatNum(selectedIds.size, lang)} জন শিক্ষার্থী একসাথে মুছবেন?`,
                `Delete ${selectedIds.size} Selected Student(s)?`
              )}
            </h3>
            <p className="text-stone-600 dark:text-slate-300">
              {tr(
                lang,
                'নির্বাচিত শিক্ষার্থীরা তালিকা ও অ্যাটেনডেন্স সার্ভার থেকে মুছে যাবে। তবে ভুল হলে উপরের Undo বাটনে ক্লিক করে সাথে সাথে ফিরিয়ে আনতে পারবেন।',
                'Selected students will be removed locally and from the attendance server. You can revert immediately using Undo.'
              )}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsBulkDeleteOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700"
              >
                {tr(lang, 'বাতিল', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmBulkDelete()}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold"
              >
                {tr(lang, 'হ্যাঁ, মুছে ফেলুন', 'Delete Selected')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Promotion Modal */}
      {isPromoteOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#141a20] rounded-xl border border-stone-200 dark:border-slate-800 w-full max-w-md p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-stone-900 dark:text-white">
              {tr(lang, `${selectedIds.size} জন শিক্ষার্থীকে প্রমোশন / সেকশন পরিবর্তন`, `Promote / Transfer ${selectedIds.size} Students`)}
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'নতুন শ্রেণি', 'Target Class')}</label>
                <select value={promoteTargetClass} onChange={e => setPromoteTargetClass(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                  {classes.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'নতুন সেকশন', 'Target Section')}</label>
                <select value={promoteTargetSection} onChange={e => setPromoteTargetSection(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900">
                  {(classes.find(c => c.name === promoteTargetClass)?.sections || [{ id: 'a', name: 'A' }]).map(s => (
                    <option key={s.id} value={s.name}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'নতুন শিক্ষাবর্ষ', 'Target Academic Year')}</label>
                <input type="text" value={promoteTargetYear} onChange={e => setPromoteTargetYear(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono" />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setIsPromoteOpen(false)} className="px-3 py-1.5 rounded-lg border border-stone-200">{tr(lang, 'বাতিল', 'Cancel')}</button>
              <button type="button" onClick={handlePromoteSelected} className="px-3 py-1.5 rounded-lg bg-[#145343] text-white font-bold">{tr(lang, 'প্রমোশন নিশ্চিত করুন', 'Confirm Promotion')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Enhanced Bulk Excel/CSV Column Mapping, Multi-Sheet & Photo Link Modal */}
      {importPreview && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#141a20] rounded-2xl border border-stone-200 dark:border-slate-800 w-full max-w-5xl max-h-[92vh] overflow-y-auto p-6 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                  <FileSpreadsheet className="w-5 h-5 text-[#145343] dark:text-emerald-400" />
                  <span>
                    {tr(
                      lang,
                      `এক্সেল শিক্ষার্থী ইমপোর্ট প্রিভিউ — ${importPreview.fileName} (${formatNum(importPreview.rows.length, lang)}টি সারি)`,
                      `Excel Student Import Preview — ${importPreview.fileName} (${importPreview.rows.length} rows)`
                    )}
                  </span>
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-slate-400">
                  {tr(
                    lang,
                    'কলাম মিলিয়ে নিন, সঠিক শ্রেণি/সেকশন নিশ্চিত করুন এবং চাইলে শিক্ষার্থীদের ছবি ফাইলও একসাথে যুক্ত করুন।',
                    'Verify column mapping, target Class/Section rules, duplicate mode, and optional student photos.'
                  )}
                </p>
              </div>
              <button type="button" onClick={() => setImportPreview(null)} className="p-1.5 rounded hover:bg-stone-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Warning if Class column is missing or blank */}
            {(!importPreview.map.className ||
              importPreview.rows.some(r => !(r[importPreview.map.className] || '').trim())) && (
              <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2.5 flex items-start gap-2 text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <div className="font-bold">
                    {!importPreview.map.className
                      ? tr(
                          lang,
                          `এক্সেলে "Class" কলাম মেলানো হয়নি — সকল শিক্ষার্থী "${importPreview.defaultClass} (${importPreview.defaultSection})" শ্রেণিতে যুক্ত হবে!`,
                          `No "Class" column is mapped — ALL rows will go into "${importPreview.defaultClass} (${importPreview.defaultSection})"!`
                        )
                      : tr(
                          lang,
                          `কিছু সারিতে শ্রেণি খালি আছে — খালি সারিগুলো "${importPreview.defaultClass} (${importPreview.defaultSection})" শ্রেণিতে যাবে।`,
                          `Some rows have an empty Class cell — empty rows will use "${importPreview.defaultClass} (${importPreview.defaultSection})".`
                        )}
                  </div>
                  <div className="text-[11px] opacity-90">
                    {tr(
                      lang,
                      'সঠিক শ্রেণিতে নিতে নিচে "লক্ষ্য শ্রেণি" পরিবর্তন করুন অথবা কলাম ম্যাপিংয়ে Class কলাম সিলেক্ট করুন।',
                      'Pick the right Target Class below or map your Excel Class column before importing.'
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Sheet, Target Class/Section, Class Rule & Duplicate Handling */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 bg-stone-50 dark:bg-slate-900/60 p-3.5 rounded-xl border border-stone-200 dark:border-slate-800">
              {importPreview.sheetNames.length > 0 && (
                <div>
                  <label className="block font-semibold text-stone-600 dark:text-slate-400 mb-1">
                    {tr(lang, 'এক্সেল শীট নির্বাচন', 'Excel Sheet')}
                  </label>
                  <select
                    value={importPreview.activeSheet}
                    onChange={e => void handleSwitchImportSheet(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {importPreview.sheetNames.map(sn => (
                      <option key={sn} value={sn}>{sn}</option>
                    ))}
                    {importPreview.sheetNames.length > 1 && (
                      <option value="__ALL_SHEETS__">
                        {tr(lang, 'সকল শীট একসাথে', 'All Sheets Combined')}
                      </option>
                    )}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-semibold text-stone-600 dark:text-slate-400 mb-1">
                  {tr(lang, 'লক্ষ্য/ডিফল্ট শ্রেণি', 'Target / Fallback Class')}
                </label>
                <select
                  value={importPreview.defaultClass}
                  onChange={e => {
                    const cls = classes.find(c => c.name === e.target.value);
                    setImportPreview(p =>
                      p ? { ...p, defaultClass: e.target.value, defaultSection: cls?.sections[0]?.name || p.defaultSection } : null
                    );
                  }}
                  className="w-full px-2.5 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
                >
                  {classes.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-stone-600 dark:text-slate-400 mb-1">
                  {tr(lang, 'লক্ষ্য/ডিফল্ট সেকশন', 'Target Section')}
                </label>
                <input
                  type="text"
                  value={importPreview.defaultSection}
                  onChange={e => setImportPreview(p => (p ? { ...p, defaultSection: e.target.value } : null))}
                  className="w-full px-2.5 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-stone-600 dark:text-slate-400 mb-1">
                  {tr(lang, 'শ্রেণি প্রয়োগ নিয়ম', 'Class Rule')}
                </label>
                <select
                  value={importPreview.classOverrideMode}
                  onChange={e =>
                    setImportPreview(p =>
                      p
                        ? {
                            ...p,
                            classOverrideMode: e.target.value as ImportPreviewState['classOverrideMode'],
                          }
                        : null
                    )
                  }
                  className="w-full px-2.5 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="fallback">{tr(lang, 'এক্সেলে না থাকলে এটি দিন', 'Use when Excel cell is empty')}</option>
                  <option value="override_all">{tr(lang, 'সবাইকে উপরের শ্রেণিতে দিন', 'Force all rows to Target Class')}</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-stone-600 dark:text-slate-400 mb-1">
                  {tr(lang, 'শিক্ষাবর্ষ', 'Academic Year')}
                </label>
                <input
                  type="text"
                  value={importPreview.defaultYear}
                  onChange={e => setImportPreview(p => (p ? { ...p, defaultYear: e.target.value } : null))}
                  className="w-full px-2.5 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-stone-600 dark:text-slate-400 mb-1">
                  {tr(lang, 'ডুপ্লিকেট / পুরাতন তথ্য', 'Duplicate Handling')}
                </label>
                <select
                  value={importPreview.duplicateMode}
                  onChange={e =>
                    setImportPreview(p =>
                      p ? { ...p, duplicateMode: e.target.value as ImportPreviewState['duplicateMode'] } : null
                    )
                  }
                  className="w-full px-2.5 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="upsert">{tr(lang, 'বিদ্যমান আপডেট ও নতুন যোগ', 'Update Existing & Add New')}</option>
                  <option value="skip_existing">{tr(lang, 'বিদ্যমান বাদ দিয়ে নতুন যোগ', 'Skip Existing, Add New Only')}</option>
                  <option value="insert_all">{tr(lang, 'সব নতুন হিসেবে যোগ', 'Add All as New')}</option>
                </select>
              </div>
            </div>

            {/* Optional Batch Photo Attachment During Import */}
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/20 p-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-bold text-amber-900 dark:text-amber-300">
                  {tr(lang, 'ঐচ্ছিক: এক্সেলের সাথে শিক্ষার্থীদের ছবি ফাইল যুক্ত করুন', 'Optional: Attach Student Photos During Import')}
                </div>
                <div className="text-[11px] text-amber-800/90 dark:text-amber-200/80">
                  {tr(
                    lang,
                    'ছবির ফাইলের নাম Student ID (যেমন 2026001.jpg), Roll বা এক্সেলের Photo কলামের নামের সাথে মিলে গেলে স্বয়ংক্রিয়ভাবে যুক্ত হবে।',
                    'Photos named by Student ID (e.g. 2026001.jpg), Roll, or matching the Photo column auto-link on import.'
                  )}
                </div>
              </div>
              <label className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer flex items-center gap-1.5 shrink-0">
                <Images className="w-3.5 h-3.5" />
                <span>
                  {Object.keys(importPreview.attachedPhotos).length > 0
                    ? tr(lang, 'আরও ছবি যোগ করুন', 'Add More Photos')
                    : tr(lang, 'ছবি নির্বাচন করুন', 'Select Photos')}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={e => {
                    if (e.target.files?.length) void handleAttachImportPhotos(e.target.files);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
            </div>

            {/* All Field Mappings */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
              {IMPORT_FIELD_DEFS.map(field => (
                <div key={field.key}>
                  <label className="block font-semibold text-stone-600 dark:text-slate-400 mb-0.5 truncate">
                    {lang === 'bn' ? field.labelBn : field.labelEn}
                  </label>
                  <select
                    value={importPreview.map[field.key] || ''}
                    onChange={e =>
                      setImportPreview(prev =>
                        prev ? { ...prev, map: { ...prev.map, [field.key]: e.target.value } } : null
                      )
                    }
                    className="w-full px-2 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="">-- {tr(lang, 'বাদ দিন', 'Skip')} --</option>
                    {importPreview.headers.map(h => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>
              ))}
            </div>

            {/* Preview Table with Resolved Destination Class */}
            <div className="overflow-x-auto border border-stone-200 dark:border-slate-800 rounded-lg max-h-56">
              <table className="w-full text-[11px] text-left">
                <thead className="bg-stone-50 dark:bg-slate-900 sticky top-0">
                  <tr>
                    <th className="p-2 text-stone-500">#</th>
                    <th className="p-2 whitespace-nowrap text-[#145343] dark:text-emerald-400">
                      {tr(lang, 'গন্তব্য শ্রেণি', 'Resolved Class')}
                    </th>
                    {importPreview.headers.map(h => <th key={h} className="p-2 whitespace-nowrap">{h}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                  {importPreview.rows.slice(0, 12).map((r, i) => {
                    const clsCol = importPreview.map.className;
                    const secCol = importPreview.map.sectionName;
                    const resolvedCls =
                      importPreview.classOverrideMode === 'override_all'
                        ? importPreview.defaultClass
                        : (clsCol ? r[clsCol] : '').trim() || importPreview.defaultClass;
                    const resolvedSec =
                      importPreview.classOverrideMode === 'override_all'
                        ? importPreview.defaultSection
                        : (secCol ? r[secCol] : '').trim() || importPreview.defaultSection;
                    return (
                      <tr key={i}>
                        <td className="p-2 font-mono text-stone-400">{i + 1}</td>
                        <td className="p-2 whitespace-nowrap font-bold text-[#145343] dark:text-emerald-300">
                          {resolvedCls} ({resolvedSec})
                        </td>
                        {importPreview.headers.map(h => <td key={h} className="p-2 whitespace-nowrap">{r[h]}</td>)}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-200 dark:border-slate-800">
              <div className="text-stone-500">
                {tr(
                  lang,
                  `মোট ${formatNum(importPreview.rows.length, lang)}টি সারি প্রসেস হবে (প্রতিটি শিক্ষার্থীর জন্য QR কোড স্বয়ংক্রিয়ভাবে তৈরি হবে)।`,
                  `${importPreview.rows.length} rows ready to process (unique QR tokens auto-assigned).`
                )}
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setImportPreview(null)} className="px-4 py-2 rounded-lg border border-stone-200 dark:border-slate-700">
                  {tr(lang, 'বাতিল', 'Cancel')}
                </button>
                <button
                  type="button"
                  disabled={importingBusy}
                  onClick={() => void handleCommitBulkImport()}
                  className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] disabled:opacity-50 text-white font-bold"
                >
                  {importingBusy
                    ? tr(lang, 'ইমপোর্ট হচ্ছে...', 'Importing...')
                    : tr(lang, 'নিশ্চিত করে ইমপোর্ট করুন', 'Confirm & Import Students')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Photo Upload & Smart Matching Modal */}
      {isBulkPhotoOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#141a20] rounded-2xl border border-stone-200 dark:border-slate-800 w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-4 text-xs">
            <div className="flex items-start justify-between gap-3 border-b border-stone-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                  <Images className="w-5 h-5 text-amber-600" />
                  <span>{tr(lang, 'একাধিক শিক্ষার্থীর ছবি একসাথে আপলোড', 'Bulk Student Photo Uploader')}</span>
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                  {tr(
                    lang,
                    'Student ID (যেমন 2026001.jpg), Roll (যেমন 01.jpg) অথবা নামের সাথে মিলিয়ে ছবি অটো-ম্যাচ হয়। এগুলো Admit Card, ID Card ও Result Card-এ ব্যবহৃত হবে।',
                    'Auto-matches photos by Student ID (e.g. 2026001.jpg), Admission No, Roll (01.jpg), or Student Name for Admit Cards, ID Cards & Result Cards.'
                  )}
                </p>
              </div>
              <button type="button" onClick={() => setIsBulkPhotoOpen(false)} className="p-1.5 rounded hover:bg-stone-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 bg-stone-50 dark:bg-slate-900/60 p-3.5 rounded-xl border border-stone-200 dark:border-slate-800">
              <div>
                <label className="block font-semibold text-stone-500 mb-1">{tr(lang, 'ম্যাচিং শ্রেণি (ঐচ্ছিক)', 'Match Scope Class')}</label>
                <select
                  value={bulkPhotoClassScope}
                  onChange={e => handleRerunBulkPhotoMatch(e.target.value, 'All')}
                  className="px-2.5 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="All">{tr(lang, 'সকল শ্রেণি', 'All Classes')}</option>
                  {classes.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-stone-500 mb-1">{tr(lang, 'সেকশন', 'Section')}</label>
                <select
                  value={bulkPhotoSectionScope}
                  onChange={e => handleRerunBulkPhotoMatch(bulkPhotoClassScope, e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="All">{tr(lang, 'সকল সেকশন', 'All Sections')}</option>
                  {(classes.find(c => c.name === bulkPhotoClassScope)?.sections || []).map(sec => (
                    <option key={sec.id} value={sec.name}>{sec.name}</option>
                  ))}
                </select>
              </div>

              <label className="ml-auto px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold cursor-pointer flex items-center gap-1.5">
                <ImagePlus className="w-4 h-4" />
                <span>{bulkPhotoBusy ? tr(lang, 'প্রসেস হচ্ছে...', 'Processing...') : tr(lang, 'ছবিসমূহ নির্বাচন করুন (Multiple)', 'Select Student Photos')}</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={e => {
                    if (e.target.files?.length) void handleBulkPhotoFiles(e.target.files);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
            </div>

            {bulkPhotoItems.length === 0 ? (
              <div className="border-2 border-dashed border-stone-300 dark:border-slate-700 rounded-xl p-10 text-center space-y-2 text-stone-500 dark:text-slate-400">
                <Images className="w-10 h-10 mx-auto text-stone-400" />
                <div className="font-semibold text-stone-700 dark:text-slate-200">
                  {tr(lang, 'উপরে "ছবিসমূহ নির্বাচন করুন" বাটনে ক্লিক করে একসাথে অনেক ছবি বাছাই করুন', 'Click "Select Student Photos" above to pick multiple JPG/PNG/WEBP files at once')}
                </div>
                <div className="text-[11px]">
                  {tr(lang, 'পরামর্শ: ছবির ফাইলের নাম শিক্ষার্থীর আইডি বা রোল দিয়ে রাখলে (যেমন 2026001.jpg বা 01.jpg) স্বয়ংক্রিয়ভাবে সঠিক শিক্ষার্থীর সাথে যুক্ত হয়ে যাবে।', 'Tip: Name files with Student ID (2026001.jpg) or Roll (01.jpg) for instant automatic matching.')}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[48vh] overflow-y-auto pr-1">
                {bulkPhotoItems.map(item => {
                  const scopedPool = students.filter(
                    s =>
                      (bulkPhotoClassScope === 'All' || s.className === bulkPhotoClassScope) &&
                      (bulkPhotoSectionScope === 'All' || s.sectionName === bulkPhotoSectionScope)
                  );
                  const dropdownList = scopedPool.length > 0 ? scopedPool : students;
                  return (
                    <div
                      key={item.id}
                      className={`p-3 rounded-xl border flex items-center gap-3 ${
                        item.matchedStudentId
                          ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20'
                          : 'border-amber-200 dark:border-amber-900 bg-amber-50/40 dark:bg-amber-950/20'
                      }`}
                    >
                      <img src={item.dataUrl} alt={item.fileName} className="w-12 h-14 rounded-lg object-cover object-top border border-stone-300 shrink-0" />
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-stone-800 dark:text-slate-200 truncate">{item.fileName}</span>
                          {item.matchedStudentId ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                              <CheckCircle2 className="w-3 h-3" /> {item.matchReason}
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400 shrink-0">
                              {tr(lang, 'অমিল — ম্যানুয়ালি দিন', 'Select manually')}
                            </span>
                          )}
                        </div>
                        <select
                          value={item.matchedStudentId}
                          onChange={e =>
                            setBulkPhotoItems(prev =>
                              prev.map(x =>
                                x.id === item.id
                                  ? {
                                      ...x,
                                      matchedStudentId: e.target.value,
                                      matchReason: e.target.value ? 'Manual match' : 'Unmatched',
                                      confidence: e.target.value ? 'exact' : 'none',
                                    }
                                  : x
                              )
                            )
                          }
                          className="w-full px-2 py-1 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="">-- {tr(lang, 'শিক্ষার্থী নির্বাচন করুন', 'Select Student')} --</option>
                          {dropdownList.map(s => (
                            <option key={s.id} value={s.id}>
                              {s.studentId} · Roll {s.rollNumber} · {s.nameEn} ({s.className}-{s.sectionName})
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBulkPhotoItems(prev => prev.filter(x => x.id !== item.id))}
                        className="p-1 text-stone-400 hover:text-rose-600"
                        title={tr(lang, 'তালিকা থেকে সরান', 'Remove')}
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-stone-200 dark:border-slate-800">
              <div className="text-stone-500">
                {tr(
                  lang,
                  `ম্যাচ হয়েছে: ${formatNum(bulkPhotoItems.filter(x => x.matchedStudentId).length, lang)} / ${formatNum(bulkPhotoItems.length, lang)} টি ছবি`,
                  `Matched: ${bulkPhotoItems.filter(x => x.matchedStudentId).length} / ${bulkPhotoItems.length} photos`
                )}
              </div>
              <div className="flex gap-2">
                {bulkPhotoItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setBulkPhotoItems([])}
                    className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700"
                  >
                    {tr(lang, 'সব মুছুন', 'Clear List')}
                  </button>
                )}
                <button type="button" onClick={() => setIsBulkPhotoOpen(false)} className="px-4 py-2 rounded-lg border border-stone-200 dark:border-slate-700">
                  {tr(lang, 'বন্ধ করুন', 'Close')}
                </button>
                <button
                  type="button"
                  disabled={bulkPhotoBusy || bulkPhotoItems.filter(x => x.matchedStudentId).length === 0}
                  onClick={() => void handleCommitBulkPhotos()}
                  className="px-4 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] disabled:opacity-50 text-white font-bold"
                >
                  {tr(lang, 'ম্যাচ করা ছবি সংরক্ষণ করুন', 'Save Matched Photos')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Photo Gallery Lightbox Modal (ID Card & Admit Card Framing Preview) */}
      {lightboxStudent && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={() => setLightboxStudentId(null)}
        >
          <div
            className="bg-white dark:bg-[#141a20] rounded-2xl border border-stone-200 dark:border-slate-800 w-full max-w-3xl overflow-hidden shadow-2xl text-xs"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-3.5 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-stone-900 dark:text-white flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#145343] dark:text-emerald-400" />
                  <span>
                    {tr(
                      lang,
                      'শিক্ষার্থীর ছবি প্রিভিউ — আইডি কার্ড ও এডমিট কার্ড',
                      'Student Photo Preview — ID Card & Admit Card Framing'
                    )}
                  </span>
                </h3>
                <p className="text-[11px] text-stone-500 dark:text-slate-400">
                  {lightboxStudent.nameEn}
                  {lightboxStudent.nameBn ? ` · ${lightboxStudent.nameBn}` : ''} · {lightboxStudent.className} ({lightboxStudent.sectionName}) · Roll #{lightboxStudent.rollNumber || '-'}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {galleryStudents.length > 1 && lightboxIndex >= 0 && (
                  <>
                    <button
                      type="button"
                      disabled={lightboxIndex <= 0}
                      onClick={() => {
                        const prev = galleryStudents[lightboxIndex - 1];
                        if (prev) setLightboxStudentId(prev.id);
                      }}
                      className="p-1.5 rounded-lg border border-stone-200 dark:border-slate-700 disabled:opacity-40 hover:bg-stone-50 dark:hover:bg-slate-800"
                      title={tr(lang, 'পূর্ববর্তী শিক্ষার্থী', 'Previous Student')}
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="px-1.5 font-mono text-[11px] text-stone-500">
                      {lightboxIndex + 1}/{galleryStudents.length}
                    </span>
                    <button
                      type="button"
                      disabled={lightboxIndex >= galleryStudents.length - 1}
                      onClick={() => {
                        const next = galleryStudents[lightboxIndex + 1];
                        if (next) setLightboxStudentId(next.id);
                      }}
                      className="p-1.5 rounded-lg border border-stone-200 dark:border-slate-700 disabled:opacity-40 hover:bg-stone-50 dark:hover:bg-slate-800"
                      title={tr(lang, 'পরবর্তী শিক্ষার্থী', 'Next Student')}
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setLightboxStudentId(null)}
                  className="p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="p-5 grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
              {/* Left: Full Portrait Preview */}
              <div className="md:col-span-5 space-y-2.5">
                <div className="aspect-[4/5] rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-100 dark:bg-slate-900 overflow-hidden flex items-center justify-center">
                  {lightboxStudent.photoDataUrl ? (
                    <img
                      src={lightboxStudent.photoDataUrl}
                      alt={lightboxStudent.nameEn}
                      className="w-full h-full object-cover object-top"
                    />
                  ) : (
                    <div className="text-center p-6 space-y-2 text-stone-400">
                      <Camera className="w-10 h-10 mx-auto" />
                      <div className="font-semibold">
                        {tr(lang, 'এখনো কোনো ছবি আপলোড করা হয়নি', 'No photo uploaded yet')}
                      </div>
                    </div>
                  )}
                </div>
                {lightboxStudent.photoFileName && (
                  <div className="text-[11px] font-mono text-stone-500 dark:text-slate-400 truncate">
                    {tr(lang, 'ফাইল:', 'File:')} {lightboxStudent.photoFileName}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setQuickPhotoTarget(lightboxStudent);
                      quickPhotoInputRef.current?.click();
                    }}
                    className="flex-1 px-3 py-2 rounded-lg bg-[#145343] hover:bg-[#0f3f33] text-white font-bold flex items-center justify-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>
                      {lightboxStudent.photoDataUrl
                        ? tr(lang, 'ছবি পরিবর্তন করুন', 'Replace Photo')
                        : tr(lang, 'ছবি আপলোড করুন', 'Upload Photo')}
                    </span>
                  </button>
                  {lightboxStudent.photoDataUrl && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveStudentPhoto(lightboxStudent)}
                      className="px-3 py-2 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 font-semibold flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'মুছুন', 'Remove')}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Right: Live ID Card & Admit Card Crop Preview */}
              <div className="md:col-span-7 space-y-4">
                {/* Mock ID Card Preview */}
                <div className="rounded-xl border border-stone-200 dark:border-slate-700 overflow-hidden bg-stone-50 dark:bg-slate-900/60">
                  <div className="px-3 py-1.5 bg-[#145343] text-white flex items-center justify-between text-[11px] font-bold">
                    <span className="truncate">{(lang === 'bn' ? profile?.nameBn : profile?.nameEn) || profile?.nameEn || 'IDSC – School Identity Card'}</span>
                    <span className="font-mono opacity-85">{academicYear}</span>
                  </div>
                  <div className="p-3.5 flex items-center gap-3.5">
                    <div className="w-16 h-20 rounded-lg border-2 border-[#145343]/30 bg-white dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                      {lightboxStudent.photoDataUrl ? (
                        <img
                          src={lightboxStudent.photoDataUrl}
                          alt={lightboxStudent.nameEn}
                          className="w-full h-full object-cover object-top"
                        />
                      ) : (
                        <span className="text-lg font-bold text-stone-400">{(lightboxStudent.nameEn || 'S')[0]}</span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-[10px] uppercase tracking-wider font-bold text-[#145343] dark:text-emerald-400">
                        {tr(lang, 'আইডি কার্ড প্রিভিউ', 'Student ID Card Preview')}
                      </div>
                      <div className="font-bold text-sm text-stone-900 dark:text-white truncate">
                        {lightboxStudent.nameEn}
                      </div>
                      {lightboxStudent.nameBn && (
                        <div className="text-[11px] text-stone-600 dark:text-slate-300 truncate">{lightboxStudent.nameBn}</div>
                      )}
                      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] text-stone-600 dark:text-slate-300 pt-1">
                        <div><strong>ID:</strong> <span className="font-mono">{lightboxStudent.studentId}</span></div>
                        <div><strong>Roll:</strong> <span className="font-mono">{lightboxStudent.rollNumber || '-'}</span></div>
                        <div><strong>Class:</strong> {lightboxStudent.className} ({lightboxStudent.sectionName})</div>
                        <div><strong>Blood:</strong> {lightboxStudent.bloodGroup || '-'}</div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Mock Admit Card Preview */}
                <div className="rounded-xl border border-stone-200 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900/40">
                  <div className="px-3 py-1.5 border-b border-stone-200 dark:border-slate-700 bg-amber-50 dark:bg-amber-950/30 flex items-center justify-between text-[11px] font-bold text-amber-900 dark:text-amber-300">
                    <span>{tr(lang, 'এডমিট কার্ড (প্রবেশপত্র) প্রিভিউ', 'Exam Admit Card Photo Preview')}</span>
                    <span className="font-mono">{lightboxStudent.academicYear || academicYear}</span>
                  </div>
                  <div className="p-3.5 flex items-center justify-between gap-3">
                    <div className="space-y-1 text-[11px] text-stone-700 dark:text-slate-300 min-w-0 flex-1">
                      <div><strong>{tr(lang, 'নাম:', 'Name:')}</strong> {lightboxStudent.nameEn}</div>
                      <div><strong>{tr(lang, 'পিতার নাম:', "Father's Name:")}</strong> {lightboxStudent.fatherName || '-'}</div>
                      <div><strong>{tr(lang, 'শ্রেণি ও সেকশন:', 'Class & Section:')}</strong> {lightboxStudent.className} · {lightboxStudent.sectionName}</div>
                      <div><strong>{tr(lang, 'রোল / আইডি:', 'Roll / ID:')}</strong> <span className="font-mono">{lightboxStudent.rollNumber || '-'} / {lightboxStudent.studentId}</span></div>
                    </div>
                    <div className="w-14 h-[70px] rounded border border-stone-300 dark:border-slate-600 bg-stone-50 dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                      {lightboxStudent.photoDataUrl ? (
                        <img
                          src={lightboxStudent.photoDataUrl}
                          alt={lightboxStudent.nameEn}
                          className="w-full h-full object-cover object-top"
                        />
                      ) : (
                        <Camera className="w-4 h-4 text-stone-400" />
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const stu = lightboxStudent;
                      setLightboxStudentId(null);
                      setQrModalState({ open: true, student: stu, mode: 'single' });
                    }}
                    className="px-3 py-1.5 rounded-lg border border-[#bfd5cc] dark:border-emerald-800 bg-[#eef5f2] dark:bg-emerald-950/50 text-[#145343] dark:text-emerald-300 font-semibold flex items-center gap-1.5"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'QR কোড দেখুন', 'Open QR Code')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const stu = lightboxStudent;
                      setLightboxStudentId(null);
                      setProfileStudent(stu);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 font-semibold text-stone-700 dark:text-slate-200"
                  >
                    {tr(lang, 'সম্পূর্ণ প্রোফাইল', 'Full Profile')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <StudentQrModal
        isOpen={qrModalState.open}
        onClose={() => setQrModalState(prev => ({ ...prev, open: false }))}
        lang={lang}
        profile={profile}
        academicYear={academicYear}
        students={filteredStudents.length > 0 ? filteredStudents : students}
        initialStudent={qrModalState.student}
        batchStudents={
          selectedIds.size > 0
            ? filteredStudents.filter(s => selectedIds.has(s.id))
            : filteredStudents
        }
        initialMode={qrModalState.mode}
        currentUser={currentUser}
        onStudentUpdated={onChanged}
        onNotice={onNotice}
        onOpenScanner={() => {
          onOpenSmartQrScanner?.();
        }}
      />
    </div>
  );
};
