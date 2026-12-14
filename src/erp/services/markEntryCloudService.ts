import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { erpDb } from '../../db/erpDatabase';
import {
  auth,
  db,
  emailToDocId,
  handleFirestoreError,
  isFirestoreUnavailableError,
  OperationType,
  stripUndefined,
} from '../../services/firebase';
import { ExamRecord, StudentMarkEntry, StudentRecord } from '../types';

export interface ApprovedMarkTeacherDoc {
  id: string;
  email: string;
  name: string;
  teacherId?: string;
  status: 'active' | 'paused';
  allowedClasses: string[];
  allowedSubjects: string[];
  createdAt?: any;
  updatedAt?: any;
  updatedByEmail: string;
}

export function sanitizeFirestoreDocId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return (cleaned || `doc_${Date.now()}`).slice(0, 150);
}

export async function checkTeacherCloudMarkAccess(
  cloudCanEdit: boolean,
  email: string | null
): Promise<{
  canSync: boolean;
  isApprovedTeacher: boolean;
  teacherDoc: ApprovedMarkTeacherDoc | null;
}> {
  if (cloudCanEdit) {
    return { canSync: true, isApprovedTeacher: false, teacherDoc: null };
  }
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !email) {
    return { canSync: false, isApprovedTeacher: false, teacherDoc: null };
  }
  const docId = emailToDocId(email);
  const path = `mark_entry_teachers/${docId}`;
  try {
    const snap = await getDoc(doc(db, 'mark_entry_teachers', docId));
    if (!snap.exists()) {
      return { canSync: false, isApprovedTeacher: false, teacherDoc: null };
    }
    const data = snap.data() as ApprovedMarkTeacherDoc;
    const active = data.status === 'active';
    return { canSync: active, isApprovedTeacher: active, teacherDoc: data };
  } catch (err) {
    if (isFirestoreUnavailableError(err)) {
      return { canSync: false, isApprovedTeacher: false, teacherDoc: null };
    }
    try {
      handleFirestoreError(err, OperationType.GET, path);
    } catch {
      // Logged structured error
    }
    return { canSync: false, isApprovedTeacher: false, teacherDoc: null };
  }
}

export async function syncExamToCloud(
  exam: ExamRecord,
  actor: { email: string; name: string }
): Promise<string> {
  const cloudExamId = sanitizeFirestoreDocId(exam.id);
  const path = `exams/${cloudExamId}`;
  const ref = doc(db, 'exams', cloudExamId);

  const sanitizedSubjects = exam.subjects.slice(0, 40).map(sub =>
    stripUndefined({
      id: sub.id,
      subjectName: sub.subjectName.slice(0, 120),
      ...(sub.subjectNameBn ? { subjectNameBn: sub.subjectNameBn.slice(0, 120) } : {}),
      fullMarks: Number(sub.fullMarks) || 100,
      passMarks: Number(sub.passMarks) || 33,
      ...(sub.theoryFull !== undefined ? { theoryFull: Number(sub.theoryFull) } : {}),
      ...(sub.theoryPass !== undefined ? { theoryPass: Number(sub.theoryPass) } : {}),
      ...(sub.practicalFull !== undefined ? { practicalFull: Number(sub.practicalFull) } : {}),
      ...(sub.practicalPass !== undefined ? { practicalPass: Number(sub.practicalPass) } : {}),
      ...(sub.mcqFull !== undefined ? { mcqFull: Number(sub.mcqFull) } : {}),
      ...(sub.mcqPass !== undefined ? { mcqPass: Number(sub.mcqPass) } : {}),
      ...(sub.isOptional !== undefined ? { isOptional: Boolean(sub.isOptional) } : {}),
      ...(sub.combineGroup ? { combineGroup: sub.combineGroup.slice(0, 60) } : {}),
      ...(sub.subjectCategory ? { subjectCategory: sub.subjectCategory } : {}),
    })
  );

  const basePayload = {
    id: cloudExamId,
    name: (exam.name || 'Examination').slice(0, 160),
    nameBn: (exam.nameBn || exam.name || 'পরীক্ষা').slice(0, 160),
    examType: exam.examType,
    academicYear: (exam.academicYear || '2026-2027').slice(0, 40),
    className: (exam.className || 'Class 1').slice(0, 80),
    sectionName: (exam.sectionName || 'All').slice(0, 80),
    startDate: (exam.startDate || '').slice(0, 20),
    publishDate: (exam.publishDate || '').slice(0, 20),
    subjects: sanitizedSubjects,
    gradingRuleId: (exam.gradingRuleId || 'rule-bd-standard').slice(0, 100),
    isPublished: Boolean(exam.isPublished),
    updatedAt: serverTimestamp(),
    updatedByEmail: actor.email.trim().toLowerCase().slice(0, 160),
    updatedByName: (actor.name || actor.email).slice(0, 100),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const existingCreatedAt = existing.data()?.createdAt;
      await updateDoc(ref, {
        ...basePayload,
        createdAt: existingCreatedAt ?? serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    }
    return cloudExamId;
  } catch (err) {
    if (isFirestoreUnavailableError(err)) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncMarksBatchToCloud(params: {
  exam: ExamRecord;
  entries: StudentMarkEntry[];
  studentsById: Map<string, StudentRecord>;
  actor: { uid: string; email: string; name: string };
}): Promise<{ synced: number; offline: boolean }> {
  const { exam, entries, studentsById, actor } = params;
  if (entries.length === 0) {
    return { synced: 0, offline: false };
  }

  try {
    const cloudExamId = await syncExamToCloud(exam, {
      email: actor.email,
      name: actor.name,
    });

    const CHUNK_SIZE = 400;
    let totalSynced = 0;

    for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
      const chunk = entries.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);

      for (const entry of chunk) {
        const markDocId = sanitizeFirestoreDocId(`${cloudExamId}__${entry.studentId}`);
        const stu = studentsById.get(entry.studentId);

        const payload = stripUndefined({
          id: markDocId,
          examId: cloudExamId,
          studentId: entry.studentId.slice(0, 120),
          ...(stu?.studentId ? { studentCode: stu.studentId.slice(0, 80) } : {}),
          ...(stu?.nameEn ? { studentName: stu.nameEn.slice(0, 140) } : {}),
          ...(stu?.rollNumber ? { rollNumber: stu.rollNumber.slice(0, 30) } : {}),
          className: (entry.className || exam.className).slice(0, 80),
          sectionName: (entry.sectionName || stu?.sectionName || 'A').slice(0, 80),
          subjectMarks: entry.subjectMarks || {},
          ...(entry.workingDays !== undefined && Number.isFinite(entry.workingDays)
            ? { workingDays: Math.max(0, Math.min(370, Math.round(entry.workingDays))) }
            : {}),
          ...(entry.presentDays !== undefined && Number.isFinite(entry.presentDays)
            ? { presentDays: Math.max(0, Math.min(370, Math.round(entry.presentDays))) }
            : {}),
          ...(entry.comments ? { comments: entry.comments.slice(0, 500) } : {}),
          ...(entry.remarks ? { remarks: entry.remarks.slice(0, 500) } : {}),
          updatedAt: serverTimestamp(),
          updatedAtIso: (entry.updatedAt || new Date().toISOString()).slice(0, 40),
          updatedBy: (entry.updatedBy || actor.name || actor.email).slice(0, 120),
          updatedByEmail: actor.email.trim().toLowerCase().slice(0, 160),
          updatedByUid: actor.uid.slice(0, 128),
        });

        batch.set(doc(db, 'exam_marks', markDocId), payload);
        totalSynced++;
      }

      await batch.commit();
    }

    return { synced: totalSynced, offline: false };
  } catch (err) {
    if (isFirestoreUnavailableError(err)) {
      return { synced: 0, offline: true };
    }
    handleFirestoreError(err, OperationType.WRITE, 'exam_marks');
  }
}

export async function pullExamsAndMarksFromCloud(examIdFilter?: string): Promise<{
  examsPulled: number;
  marksPulled: number;
  offline: boolean;
}> {
  try {
    const [examSnap, markSnap] = await Promise.all([
      getDocs(query(collection(db, 'exams'), limit(100))),
      examIdFilter
        ? getDocs(
            query(
              collection(db, 'exam_marks'),
              where('examId', '==', sanitizeFirestoreDocId(examIdFilter)),
              limit(600)
            )
          )
        : getDocs(query(collection(db, 'exam_marks'), limit(1200))),
    ]);

    const localExams = await erpDb.exams.toArray();
    const localExamMap = new Map(localExams.map(e => [e.id, e]));
    const examsToPut: ExamRecord[] = [];

    examSnap.forEach(docSnap => {
      const d = docSnap.data() as Record<string, any>;
      const updatedIso =
        typeof d.updatedAt?.toDate === 'function'
          ? d.updatedAt.toDate().toISOString()
          : new Date().toISOString();
      const createdIso =
        typeof d.createdAt?.toDate === 'function'
          ? d.createdAt.toDate().toISOString()
          : updatedIso;

      const local = localExamMap.get(d.id);
      if (local && local.updatedAt > updatedIso) return;

      examsToPut.push({
        id: d.id,
        name: d.name,
        nameBn: d.nameBn || d.name,
        examType: d.examType,
        academicYear: d.academicYear,
        className: d.className,
        sectionName: d.sectionName || 'All',
        startDate: d.startDate || '',
        publishDate: d.publishDate || '',
        subjects: Array.isArray(d.subjects) ? d.subjects : [],
        gradingRuleId: d.gradingRuleId || 'rule-bd-standard',
        isPublished: Boolean(d.isPublished),
        createdAt: local?.createdAt || createdIso,
        updatedAt: updatedIso,
      });
    });

    if (examsToPut.length > 0) {
      await erpDb.exams.bulkPut(examsToPut);
    }

    const localMarks = await erpDb.marks.toArray();
    const localMarkMap = new Map(localMarks.map(m => [m.id, m]));
    const marksToPut: StudentMarkEntry[] = [];

    markSnap.forEach(docSnap => {
      const d = docSnap.data() as Record<string, any>;
      const updatedIso =
        typeof d.updatedAtIso === 'string' && d.updatedAtIso
          ? d.updatedAtIso
          : typeof d.updatedAt?.toDate === 'function'
          ? d.updatedAt.toDate().toISOString()
          : new Date().toISOString();

      const localId = `${d.examId}__${d.studentId}`;
      const local = localMarkMap.get(localId);
      if (local && local.updatedAt > updatedIso) return;

      marksToPut.push({
        id: localId,
        examId: d.examId,
        studentId: d.studentId,
        className: d.className,
        sectionName: d.sectionName,
        subjectMarks: d.subjectMarks || {},
        ...(typeof d.workingDays === 'number' ? { workingDays: d.workingDays } : {}),
        ...(typeof d.presentDays === 'number' ? { presentDays: d.presentDays } : {}),
        ...(typeof d.comments === 'string' ? { comments: d.comments } : {}),
        ...(typeof d.remarks === 'string' ? { remarks: d.remarks } : {}),
        updatedAt: updatedIso,
        updatedBy: d.updatedBy || d.updatedByEmail || 'Cloud',
      });
    });

    if (marksToPut.length > 0) {
      await erpDb.marks.bulkPut(marksToPut);
    }

    return {
      examsPulled: examsToPut.length,
      marksPulled: marksToPut.length,
      offline: false,
    };
  } catch (err) {
    if (isFirestoreUnavailableError(err)) {
      return { examsPulled: 0, marksPulled: 0, offline: true };
    }
    handleFirestoreError(err, OperationType.LIST, 'exam_marks');
  }
}

export async function listApprovedMarkTeachers(): Promise<ApprovedMarkTeacherDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, 'mark_entry_teachers'), limit(200)));
    return snap.docs.map(d => d.data() as ApprovedMarkTeacherDoc);
  } catch (err) {
    if (isFirestoreUnavailableError(err)) return [];
    handleFirestoreError(err, OperationType.LIST, 'mark_entry_teachers');
  }
}

export async function upsertApprovedMarkTeacher(params: {
  email: string;
  name: string;
  teacherId?: string;
  status: 'active' | 'paused';
  allowedClasses: string[];
  allowedSubjects: string[];
  actorEmail: string;
}): Promise<void> {
  const cleanEmail = params.email.trim().toLowerCase();
  const docId = emailToDocId(cleanEmail);
  const path = `mark_entry_teachers/${docId}`;
  const ref = doc(db, 'mark_entry_teachers', docId);
  try {
    const existing = await getDoc(ref);
    const base = stripUndefined({
      id: docId,
      email: cleanEmail.slice(0, 160),
      name: params.name.trim().slice(0, 100),
      ...(params.teacherId ? { teacherId: params.teacherId.slice(0, 100) } : {}),
      status: params.status,
      allowedClasses: params.allowedClasses.slice(0, 30),
      allowedSubjects: params.allowedSubjects.slice(0, 60),
      updatedAt: serverTimestamp(),
      updatedByEmail: params.actorEmail.trim().toLowerCase().slice(0, 160),
    });

    if (existing.exists()) {
      await updateDoc(ref, {
        ...base,
        createdAt: existing.data()?.createdAt ?? serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...base,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function removeApprovedMarkTeacher(email: string): Promise<void> {
  const docId = emailToDocId(email);
  const path = `mark_entry_teachers/${docId}`;
  try {
    await deleteDoc(doc(db, 'mark_entry_teachers', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
