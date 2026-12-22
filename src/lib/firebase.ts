import { initializeApp, getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  collection,
  onSnapshot,
  setDoc,
  deleteDoc,
  writeBatch,
  Unsubscribe
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { CommissionRecord, GoogleSheetSettings, EmailSettings } from '../types';

const app = !getApps().length ? initializeApp(firebaseConfig) : getApps()[0];
export const db = (firebaseConfig as any).firestoreDatabaseId
  ? getFirestore(app, (firebaseConfig as any).firestoreDatabaseId)
  : getFirestore(app);
export const auth = getAuth(app);

/**
 * Recursively strips `undefined` values from objects/arrays because Firestore
 * rejects any document payload containing `undefined` field values.
 */
export function sanitizeForFirestore<T>(input: T): T {
  if (input === null || input === undefined) {
    return input;
  }
  if (Array.isArray(input)) {
    return input
      .filter((item) => item !== undefined)
      .map((item) => sanitizeForFirestore(item)) as unknown as T;
  }
  if (typeof input === 'object') {
    const cleaned: Record<string, any> = {};
    for (const [key, value] of Object.entries(input as Record<string, any>)) {
      if (value !== undefined) {
        cleaned[key] = sanitizeForFirestore(value);
      }
    }
    return cleaned as T;
  }
  return input;
}

let firestoreDatabaseMissing = false;

export function isFirestoreDatabaseMissing(): boolean {
  return firestoreDatabaseMissing;
}

function detectMissingDatabaseError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  const code = (error as any)?.code || '';
  return (
    code === 'not-found' ||
    msg.includes('does not exist') ||
    msg.includes('NOT_FOUND') ||
    msg.includes('database (default)')
  );
}

// Validate Connection to Firestore on startup
export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, '_connection_test', 'status'));
    firestoreDatabaseMissing = false;
    return true;
  } catch (error) {
    if (detectMissingDatabaseError(error)) {
      firestoreDatabaseMissing = true;
      console.warn('Firestore database (default) not found; running in local + Google Sheets mode.');
      return false;
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore client is offline or checking connection.');
    }
    return false;
  }
}
testFirestoreConnection();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null, throwErr = true) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map((provider) => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  if (throwErr) {
    throw new Error(JSON.stringify(errInfo));
  }
}

const COLLECTION_RECORDS = 'commission_records';
const COLLECTION_SETTINGS = 'app_settings';

/**
 * Subscribes to real-time changes in Firestore commission_records collection.
 * Any update made on iPhone, iPad, or Web is immediately broadcasted to all active devices.
 */
export function subscribeToRecords(
  onUpdate: (records: CommissionRecord[], fromCache: boolean) => void,
  onFirstEmpty?: () => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const colRef = collection(db, COLLECTION_RECORDS);
  let handledEmpty = false;

  return onSnapshot(
    colRef,
    { includeMetadataChanges: false },
    async (snapshot) => {
      if (snapshot.empty) {
        if (!handledEmpty && onFirstEmpty) {
          handledEmpty = true;
          try {
            // Double-check sentinel doc so two devices don't re-seed simultaneously
            const seedDoc = await getDoc(doc(db, COLLECTION_SETTINGS, 'seed_v1'));
            if (!seedDoc.exists()) {
              onFirstEmpty();
            } else {
              onUpdate([], snapshot.metadata.fromCache);
            }
          } catch {
            onFirstEmpty();
          }
        }
        return;
      }

      handledEmpty = true;
      const records: CommissionRecord[] = [];
      snapshot.forEach((docSnap) => {
        records.push(docSnap.data() as CommissionRecord);
      });
      onUpdate(records, snapshot.metadata.fromCache);
    },
    (error) => {
      if (detectMissingDatabaseError(error)) {
        firestoreDatabaseMissing = true;
        if (onError) onError(error);
        return;
      }
      handleFirestoreError(error, OperationType.GET, COLLECTION_RECORDS, false);
      if (onError) onError(error);
    }
  );
}

/**
 * Saves or updates a single record in Firestore.
 */
export async function saveRecordToFirestore(record: CommissionRecord): Promise<void> {
  if (firestoreDatabaseMissing) return;
  const path = `${COLLECTION_RECORDS}/${record.id}`;
  try {
    const docRef = doc(db, COLLECTION_RECORDS, record.id);
    const cleanPayload = sanitizeForFirestore(record);
    await setDoc(docRef, cleanPayload, { merge: true });
  } catch (error) {
    if (detectMissingDatabaseError(error)) {
      firestoreDatabaseMissing = true;
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Batch saves multiple records to Firestore (in chunks of 400 to avoid Firestore 500 ops limit).
 */
export async function saveBatchRecordsToFirestore(records: CommissionRecord[]): Promise<void> {
  if (!records.length || firestoreDatabaseMissing) return;

  const chunkSize = 400;
  for (let i = 0; i < records.length; i += chunkSize) {
    const chunk = records.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    chunk.forEach((rec) => {
      if (!rec.id) return;
      const ref = doc(db, COLLECTION_RECORDS, rec.id);
      batch.set(ref, sanitizeForFirestore(rec), { merge: true });
    });
    try {
      await batch.commit();
    } catch (error) {
      if (detectMissingDatabaseError(error)) {
        firestoreDatabaseMissing = true;
        return;
      }
      handleFirestoreError(error, OperationType.WRITE, COLLECTION_RECORDS);
    }
  }
}

/**
 * Deletes a single record from Firestore.
 */
export async function deleteRecordFromFirestore(recordId: string): Promise<void> {
  if (firestoreDatabaseMissing) return;
  const path = `${COLLECTION_RECORDS}/${recordId}`;
  try {
    const docRef = doc(db, COLLECTION_RECORDS, recordId);
    await deleteDoc(docRef);
  } catch (error) {
    if (detectMissingDatabaseError(error)) {
      firestoreDatabaseMissing = true;
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Batch deletes multiple records from Firestore (e.g. after deduplication).
 */
export async function deleteBatchRecordsFromFirestore(recordIds: string[]): Promise<void> {
  if (!recordIds.length || firestoreDatabaseMissing) return;

  const chunkSize = 400;
  for (let i = 0; i < recordIds.length; i += chunkSize) {
    const chunk = recordIds.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    chunk.forEach((id) => {
      if (!id) return;
      batch.delete(doc(db, COLLECTION_RECORDS, id));
    });
    try {
      await batch.commit();
    } catch (error) {
      if (detectMissingDatabaseError(error)) {
        firestoreDatabaseMissing = true;
        return;
      }
      handleFirestoreError(error, OperationType.DELETE, COLLECTION_RECORDS);
    }
  }
}

/**
 * Seeds initial records once and records sentinel flag.
 */
export async function seedFirestoreRecords(records: CommissionRecord[]): Promise<void> {
  await saveBatchRecordsToFirestore(records);
  try {
    await setDoc(doc(db, COLLECTION_SETTINGS, 'seed_v1'), {
      seededAt: new Date().toISOString(),
      count: records.length
    });
  } catch (error) {
    console.warn('Could not write seed sentinel:', error);
  }
}

/**
 * Subscribes to real-time Google Sheet settings changes across all devices.
 */
export function subscribeToSheetSettings(
  onUpdate: (settings: GoogleSheetSettings) => void
): Unsubscribe {
  const docRef = doc(db, COLLECTION_SETTINGS, 'sheets');
  return onSnapshot(
    docRef,
    (docSnap) => {
      if (docSnap.exists()) {
        onUpdate(docSnap.data() as GoogleSheetSettings);
      }
    },
    (error) => {
      console.warn('Real-time sheet settings subscription error:', error);
    }
  );
}

/**
 * Saves Google Sheet settings to Firestore for cross-device synchronization.
 * Explicitly omits transient in-memory OAuth accessToken.
 */
export async function saveSheetSettingsToFirestore(settings: GoogleSheetSettings): Promise<void> {
  if (firestoreDatabaseMissing) return;
  try {
    const { accessToken: _omitToken, ...persistable } = settings;
    const docRef = doc(db, COLLECTION_SETTINGS, 'sheets');
    await setDoc(docRef, sanitizeForFirestore(persistable), { merge: true });
  } catch (error) {
    if (detectMissingDatabaseError(error)) {
      firestoreDatabaseMissing = true;
      return;
    }
    console.warn('Failed to save sheet settings to Firestore:', error);
  }
}

/**
 * Subscribes to real-time Email settings changes across all devices.
 */
export function subscribeToEmailSettings(
  onUpdate: (settings: EmailSettings) => void
): Unsubscribe {
  const docRef = doc(db, COLLECTION_SETTINGS, 'email');
  return onSnapshot(
    docRef,
    (docSnap) => {
      if (docSnap.exists()) {
        onUpdate(docSnap.data() as EmailSettings);
      }
    },
    (error) => {
      console.warn('Real-time email settings subscription error:', error);
    }
  );
}

/**
 * Saves Email settings to Firestore for cross-device synchronization.
 */
export async function saveEmailSettingsToFirestore(settings: EmailSettings): Promise<void> {
  if (firestoreDatabaseMissing) return;
  try {
    const docRef = doc(db, COLLECTION_SETTINGS, 'email');
    await setDoc(docRef, sanitizeForFirestore(settings), { merge: true });
  } catch (error) {
    if (detectMissingDatabaseError(error)) {
      firestoreDatabaseMissing = true;
      return;
    }
    console.warn('Failed to save email settings to Firestore:', error);
  }
}
