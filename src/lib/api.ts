import type { HabitItem, PackingItem, TaskItem, TripItem } from '../types.ts';
import { FIRESTORE_SESSION_TOKEN, firestoreStore } from './firestore-store.ts';
import { SUPABASE_SESSION_TOKEN, supabaseStore } from './supabase-store.ts';

function isFirestoreToken(token: string | null | undefined): boolean {
  return token === FIRESTORE_SESSION_TOKEN;
}

function isSupabaseToken(token: string | null | undefined): boolean {
  return token === SUPABASE_SESSION_TOKEN;
}

function requireAuthorizedSession(token: string | null | undefined): never {
  throw new Error(
    token
      ? 'Invalid authentication session. Please sign in again.'
      : 'Authentication required. Please sign in to continue.'
  );
}

export const api = {
  async logout(): Promise<{ ok: boolean }> {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
    } catch {
      // Ignore if static hosting does not expose /api/auth/logout
    }
    return { ok: true };
  },

  // Tasks
  listTasks(token: string): Promise<{ tasks: TaskItem[] }> {
    if (isSupabaseToken(token)) return supabaseStore.listTasks();
    if (isFirestoreToken(token)) return firestoreStore.listTasks();
    requireAuthorizedSession(token);
  },
  createTask(
    token: string,
    body: { title: string; mode?: string; notes?: string }
  ): Promise<{ task: TaskItem }> {
    if (isSupabaseToken(token)) return supabaseStore.createTask(body);
    if (isFirestoreToken(token)) return firestoreStore.createTask(body);
    requireAuthorizedSession(token);
  },
  updateTask(
    token: string,
    id: number,
    body: {
      title?: string;
      isCompleted?: boolean;
      notes?: string | null;
      mode?: string;
    }
  ): Promise<{ task: TaskItem }> {
    if (isSupabaseToken(token)) return supabaseStore.updateTask(id, body);
    if (isFirestoreToken(token)) return firestoreStore.updateTask(id, body);
    requireAuthorizedSession(token);
  },
  deleteTask(token: string, id: number): Promise<{ ok: boolean }> {
    if (isSupabaseToken(token)) return supabaseStore.deleteTask(id);
    if (isFirestoreToken(token)) return firestoreStore.deleteTask(id);
    requireAuthorizedSession(token);
  },

  // Habits
  listHabits(token: string): Promise<{ habits: HabitItem[] }> {
    if (isSupabaseToken(token)) return supabaseStore.listHabits();
    if (isFirestoreToken(token)) return firestoreStore.listHabits();
    requireAuthorizedSession(token);
  },
  createHabit(
    token: string,
    body: { title: string; category?: string; targetMinutes?: number | null }
  ): Promise<{ habit: HabitItem }> {
    if (isSupabaseToken(token)) return supabaseStore.createHabit(body);
    if (isFirestoreToken(token)) return firestoreStore.createHabit(body);
    requireAuthorizedSession(token);
  },
  toggleHabit(token: string, id: number): Promise<{ habit: HabitItem }> {
    if (isSupabaseToken(token)) return supabaseStore.toggleHabit(id);
    if (isFirestoreToken(token)) return firestoreStore.toggleHabit(id);
    requireAuthorizedSession(token);
  },
  deleteHabit(token: string, id: number): Promise<{ ok: boolean }> {
    if (isSupabaseToken(token)) return supabaseStore.deleteHabit(id);
    if (isFirestoreToken(token)) return firestoreStore.deleteHabit(id);
    requireAuthorizedSession(token);
  },

  // Trips
  listTrips(token: string): Promise<{ trips: TripItem[] }> {
    if (isSupabaseToken(token)) return supabaseStore.listTrips();
    if (isFirestoreToken(token)) return firestoreStore.listTrips();
    requireAuthorizedSession(token);
  },
  createTrip(
    token: string,
    body: {
      destination: string;
      subtitle?: string;
      travelDate: string;
      coverKey: string;
      packingList: PackingItem[];
    }
  ): Promise<{ trip: TripItem }> {
    if (isSupabaseToken(token)) return supabaseStore.createTrip(body);
    if (isFirestoreToken(token)) return firestoreStore.createTrip(body);
    requireAuthorizedSession(token);
  },
  updateTrip(
    token: string,
    id: number,
    body: {
      destination?: string;
      subtitle?: string | null;
      travelDate?: string;
      coverKey?: string;
      packingList?: PackingItem[];
    }
  ): Promise<{ trip: TripItem }> {
    if (isSupabaseToken(token)) return supabaseStore.updateTrip(id, body);
    if (isFirestoreToken(token)) return firestoreStore.updateTrip(id, body);
    requireAuthorizedSession(token);
  },
  deleteTrip(token: string, id: number): Promise<{ ok: boolean }> {
    if (isSupabaseToken(token)) return supabaseStore.deleteTrip(id);
    if (isFirestoreToken(token)) return firestoreStore.deleteTrip(id);
    requireAuthorizedSession(token);
  },
};
