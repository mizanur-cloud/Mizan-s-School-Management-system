import { SchoolClass, SchoolSettings, Subject, Teacher, TimetableEntry } from '../types';
import routineBackupSeed from './routineBackupSeed.json';

interface RoutineBackupSeed {
  classes: SchoolClass[];
  teachers: Teacher[];
  subjects: Subject[];
  settings: SchoolSettings;
  entries: TimetableEntry[];
}

const backupSeed = routineBackupSeed as unknown as RoutineBackupSeed;

export const INITIAL_SUBJECTS: Subject[] = backupSeed.subjects;
export const INITIAL_TEACHERS: Teacher[] = backupSeed.teachers;
export const INITIAL_CLASSES: SchoolClass[] = backupSeed.classes;
export const INITIAL_SETTINGS: SchoolSettings = backupSeed.settings;
export const INITIAL_TIMETABLE_ENTRIES: TimetableEntry[] = backupSeed.entries;
