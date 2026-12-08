import { useEffect, useState } from 'react';
import { subscribe, currentJobs, onStoredChange } from '../services/offline/downloads';

// The downloads in progress (and those that just finished), for any screen.
export function useDownloads() {
  const [jobs, setJobs] = useState(currentJobs);
  useEffect(() => subscribe(setJobs), []);
  return jobs;
}

// One job by id, or null.
export function useDownload(id) {
  const jobs = useDownloads();
  return jobs.find((job) => job.id === id) || null;
}

// A number that changes whenever something is added to or removed from the
// phone, so lists of downloaded content know to look again.
export function useStoredVersion() {
  const [version, setVersion] = useState(0);
  useEffect(() => onStoredChange(() => setVersion((v) => v + 1)), []);
  return version;
}

// 0-100, or null while the size is not yet known.
export function percentOf(job) {
  if (!job) return null;
  if (job.status === 'done') return 100;
  if (!job.total) return null;
  return Math.max(0, Math.min(100, Math.round((job.received / job.total) * 100)));
}
