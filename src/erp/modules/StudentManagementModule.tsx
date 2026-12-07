import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Download,
  Edit2,
  Eye,
  GraduationCap,
  Plus,
  QrCode,
  ScanLine,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { erpDb } from '../../db/erpDatabase';
import { formatNum, tr } from '../i18n';
import { recordErpAudit } from '../security';
import { exportRowsToCsv, exportRowsToExcel } from '../services/erpExportService';
import { autoMatchColumn, parseDocumentLocally } from '../services/documentImportService';
import { StudentQrModal } from '../components/StudentQrModal';
import { StudentQrScannerModal } from '../components/StudentQrScannerModal';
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
}) => {
  const [search, setSearch] = useState('');
  const [filterClass, setFilterClass] = useState('All');
  const [filterSection, setFilterSection] = useState('All');
  const [filterStatus, setFilterStatus] = useState<string>('Active');

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Partial<StudentRecord>>(() =>
    EMPTY_STUDENT(academicYear, classes[0]?.name || 'Play', classes[0]?.sections[0]?.name || 'A')
  );
  const [profileStudent, setProfileStudent] = useState<StudentRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StudentRecord | null>(null);

  // Student QR Generator & Camera Scanner state
  const [qrModalState, setQrModalState] = useState<{
    open: boolean;
    student?: StudentRecord | null;
    mode: 'single' | 'batch';
  }>({ open: false, student: null, mode: 'single' });
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);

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
  const [importPreview, setImportPreview] = useState<{
    headers: string[];
    rows: Record<string, string>[];
    map: Record<string, string>;
  } | null>(null);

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
      .sort((a, b) => Number(a.rollNumber || 9999) - Number(b.rollNumber || 9999));
  }, [students, search, filterClass, filterSection, filterStatus]);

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

  const handlePhotoUpload = (file: File, field: 'photoDataUrl' | 'guardianPhotoDataUrl') => {
    const reader = new FileReader();
    reader.onload = () => setForm(prev => ({ ...prev, [field]: String(reader.result || '') }));
    reader.readAsDataURL(file);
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
    };

    await erpDb.students.put(record);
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
    onNotice(tr(lang, 'শিক্ষার্থীর তথ্য সংরক্ষিত হয়েছে।', 'Student record saved.'));
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    await erpDb.students.delete(deleteTarget.id);
    await recordErpAudit({
      actorUsername: currentUser.username,
      actorRole: currentUser.role,
      action: 'delete',
      module: 'Students',
      targetId: deleteTarget.id,
      summary: `Deleted student ${deleteTarget.nameEn} (${deleteTarget.admissionNo})`,
    });
    setDeleteTarget(null);
    onChanged();
    onNotice(tr(lang, 'শিক্ষার্থীর তথ্য মুছে ফেলা হয়েছে।', 'Student record deleted.'));
  };

  const handlePromoteSelected = async () => {
    if (selectedIds.size === 0) return;
    const now = new Date().toISOString();
    const targets = students.filter(s => selectedIds.has(s.id));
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
      await erpDb.students.update(s.id, {
        className: promoteTargetClass,
        sectionName: promoteTargetSection,
        academicYear: promoteTargetYear,
        academicHistory: history,
        updatedAt: now,
        updatedBy: currentUser.username,
      });
    }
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
      const parsed = await parseDocumentLocally(file);
      if (parsed.rows.length === 0) {
        onNotice(tr(lang, 'ফাইলে কোনো সারণি ডেটা পাওয়া যায়নি।', 'No tabular rows detected in file.'));
        return;
      }
      const h = parsed.headers;
      setImportPreview({
        headers: h,
        rows: parsed.rows,
        map: {
          studentId: autoMatchColumn(h, ['student id', 'studentid', 'id']),
          admissionNo: autoMatchColumn(h, ['admission', 'adm', 'ভর্তি']),
          nameEn: autoMatchColumn(h, ['name (en)', 'english name', 'student name', 'name']),
          nameBn: autoMatchColumn(h, ['name (bn)', 'bangla name', 'নাম']),
          fatherName: autoMatchColumn(h, ['father', 'পিতা']),
          motherName: autoMatchColumn(h, ['mother', 'মাতা']),
          guardianPhone: autoMatchColumn(h, ['phone', 'mobile', 'contact', 'মোবাইল']),
          className: autoMatchColumn(h, ['class', 'শ্রেণি']),
          sectionName: autoMatchColumn(h, ['section', 'শাখা']),
          rollNumber: autoMatchColumn(h, ['roll', 'রোল']),
          gender: autoMatchColumn(h, ['gender', 'লিঙ্গ']),
        },
      });
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to parse file');
    }
  };

  const handleCommitBulkImport = async () => {
    if (!importPreview) return;
    const now = new Date().toISOString();
    const m = importPreview.map;
    const toInsert: StudentRecord[] = importPreview.rows
      .map((r, idx) => {
        const nameEn = (m.nameEn ? r[m.nameEn] : '') || (m.nameBn ? r[m.nameBn] : '') || '';
        if (!nameEn.trim()) return null;
        return {
          id: `stu-${Date.now()}-${idx}`,
          studentId: (m.studentId ? r[m.studentId] : '') || `STU-${Date.now().toString().slice(-4)}-${idx + 1}`,
          admissionNo: (m.admissionNo ? r[m.admissionNo] : '') || `ADM-${academicYear}-${idx + 101}`,
          nameEn: nameEn.trim(),
          nameBn: (m.nameBn ? r[m.nameBn] : '') || nameEn.trim(),
          fatherName: m.fatherName ? r[m.fatherName] : '',
          motherName: m.motherName ? r[m.motherName] : '',
          guardianName: m.fatherName ? r[m.fatherName] : '',
          guardianPhone: m.guardianPhone ? r[m.guardianPhone] : '',
          guardianRelation: 'Father',
          dob: '',
          gender: ((m.gender && r[m.gender]?.toLowerCase().includes('f')) ? 'Female' : 'Male') as 'Male' | 'Female',
          presentAddress: '',
          permanentAddress: '',
          className: (m.className ? r[m.className] : '') || classes[0]?.name || 'Class 1',
          sectionName: (m.sectionName ? r[m.sectionName] : '') || 'A',
          rollNumber: (m.rollNumber ? r[m.rollNumber] : '') || String(idx + 1),
          academicYear,
          admissionDate: now.slice(0, 10),
          status: 'Active' as StudentStatus,
          createdAt: now,
          updatedAt: now,
          createdBy: currentUser.username,
        } as StudentRecord;
      })
      .filter((x): x is StudentRecord => x !== null);

    if (toInsert.length > 0) {
      await erpDb.students.bulkPut(toInsert);
      await recordErpAudit({
        actorUsername: currentUser.username,
        actorRole: currentUser.role,
        action: 'import',
        module: 'Students',
        summary: `Bulk imported ${toInsert.length} students from spreadsheet`,
      });
    }
    setImportPreview(null);
    onChanged();
    onNotice(tr(lang, `${toInsert.length} জন শিক্ষার্থী সফলভাবে যুক্ত হয়েছে।`, `Imported ${toInsert.length} students.`));
  };

  const handleExportStudents = (format: 'xlsx' | 'csv') => {
    const headers = [
      'Student ID', 'Admission No', 'Name (English)', 'Name (Bangla)', 'Class', 'Section', 'Shift', 'Version', 'Group', 'Roll',
      'Father Name', 'Mother Name', 'Guardian Phone', 'Gender', 'Religion', 'Birth Reg No', 'Status', 'Academic Year',
    ];
    const rows = filteredStudents.map(s => [
      s.studentId, s.admissionNo, s.nameEn, s.nameBn, s.className, s.sectionName, s.shift || 'Morning', s.version || 'Bangla', s.group || 'General', s.rollNumber,
      s.fatherName, s.motherName, s.guardianPhone, s.gender, s.religion || '', s.birthRegNo || '', s.status, s.academicYear,
    ]);
    if (format === 'csv') exportRowsToCsv(`Students_${academicYear}`, headers, rows);
    else exportRowsToExcel(`Students_${academicYear}`, 'Students', headers, rows);
  };

  return (
    <div className="space-y-5">
      {/* Header & Primary Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-[#145343] dark:text-emerald-400" />
            <span>{tr(lang, 'শিক্ষার্থী ব্যবস্থাপনা ও ডাটাবেস', 'Student Management Database')}</span>
          </h2>
          <p className="text-xs text-stone-500 dark:text-slate-400">
            {tr(lang, `মোট প্রদর্শিত: ${formatNum(filteredStudents.length, lang)} জন`, `Showing ${filteredStudents.length} students`)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="px-3 py-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-stone-50 cursor-pointer font-semibold text-stone-700 dark:text-slate-200 flex items-center gap-1.5">
            <Upload className="w-3.5 h-3.5 text-[#145343] dark:text-emerald-400" />
            <span>{tr(lang, 'Excel/CSV ইমপোর্ট', 'Bulk Import')}</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) void handleBulkFile(f);
              }}
            />
          </label>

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

          <button
            type="button"
            onClick={() => setIsQrScannerOpen(true)}
            className="px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold flex items-center gap-1.5"
          >
            <ScanLine className="w-3.5 h-3.5" />
            <span>{tr(lang, 'QR ক্যামেরা উপস্থিতি', 'Scan QR Attendance')}</span>
          </button>

          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() => setIsPromoteOpen(true)}
              className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold flex items-center gap-1.5"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              <span>{tr(lang, `প্রমোশন (${formatNum(selectedIds.size, lang)})`, `Promote (${selectedIds.size})`)}</span>
            </button>
          )}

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
      </div>

      {/* Table */}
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
                <th className="p-3">{tr(lang, 'শিক্ষার্থীর নাম', 'Student Name')}</th>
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
                      {stu.photoDataUrl ? (
                        <img src={stu.photoDataUrl} alt={stu.nameEn} className="w-8 h-8 rounded-full object-cover border border-stone-200" />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-[#eef5f2] dark:bg-emerald-950 text-[#145343] dark:text-emerald-300 flex items-center justify-center font-bold">
                          {(stu.nameEn || stu.nameBn || 'S')[0]}
                        </div>
                      )}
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
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'শিক্ষার্থীর ছবি', 'Student Photograph')}</label>
                <input type="file" accept="image/*" onChange={e => e.target.files?.[0] && handlePhotoUpload(e.target.files[0], 'photoDataUrl')} className="text-[11px]" />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr(lang, 'অভিভাবকের ছবি (ঐচ্ছিক)', 'Guardian Photograph')}</label>
                <input type="file" accept="image/*" onChange={e => e.target.files?.[0] && handlePhotoUpload(e.target.files[0], 'guardianPhotoDataUrl')} className="text-[11px]" />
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
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-stone-900 dark:text-white">{profileStudent.nameEn} ({profileStudent.nameBn})</h3>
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

      {/* Bulk Excel/CSV Column Mapping & Preview Modal */}
      {importPreview && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#141a20] rounded-2xl border border-stone-200 dark:border-slate-800 w-full max-w-3xl max-h-[88vh] overflow-y-auto p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-stone-900 dark:text-white">
                {tr(lang, `শিক্ষার্থী ইমপোর্ট প্রিভিউ (${importPreview.rows.length}টি সারি)`, `Student Import Preview (${importPreview.rows.length} rows)`)}
              </h3>
              <button type="button" onClick={() => setImportPreview(null)} className="p-1"><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {Object.entries(importPreview.map).map(([field, col]) => (
                <div key={field}>
                  <label className="block font-semibold text-stone-600 dark:text-slate-400 mb-0.5">{field}</label>
                  <select
                    value={col}
                    onChange={e => setImportPreview({ ...importPreview, map: { ...importPreview.map, [field]: e.target.value } })}
                    className="w-full px-2 py-1.5 rounded border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="">-- Skip --</option>
                    {importPreview.headers.map(h => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>
              ))}
            </div>
            <div className="overflow-x-auto border border-stone-200 dark:border-slate-800 rounded-lg max-h-56">
              <table className="w-full text-[11px] text-left">
                <thead className="bg-stone-50 dark:bg-slate-900">
                  <tr>{importPreview.headers.map(h => <th key={h} className="p-2">{h}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                  {importPreview.rows.slice(0, 8).map((r, i) => (
                    <tr key={i}>{importPreview.headers.map(h => <td key={h} className="p-2">{r[h]}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setImportPreview(null)} className="px-4 py-2 rounded-lg border border-stone-200">{tr(lang, 'বাতিল', 'Cancel')}</button>
              <button type="button" onClick={handleCommitBulkImport} className="px-4 py-2 rounded-lg bg-[#145343] text-white font-bold">
                {tr(lang, 'নিশ্চিত করে ইমপোর্ট করুন', 'Confirm Import')}
              </button>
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
        onOpenScanner={() => setIsQrScannerOpen(true)}
      />

      <StudentQrScannerModal
        isOpen={isQrScannerOpen}
        onClose={() => setIsQrScannerOpen(false)}
        lang={lang}
        students={students}
        academicYear={academicYear}
        currentUser={currentUser}
        onChanged={onChanged}
        onNotice={onNotice}
      />
    </div>
  );
};
