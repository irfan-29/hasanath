import { useDownloads, percentOf } from '../hooks/useDownloads';
import { t } from '../i18n';

// A small panel above the tab bar showing what is downloading, on every
// screen. It is how a translation added in Settings keeps reporting its
// progress after the reader has saved and moved on.
export default function DownloadTray() {
  const jobs = useDownloads();
  if (!jobs.length) return null;

  return (
    <div className="download-tray" role="status" aria-live="polite">
      {jobs.slice(0, 3).map((job) => {
        const pct = percentOf(job);
        const done = job.status === 'done';
        const failed = job.status === 'error';
        return (
          <div className={`download-tray-item${done ? ' is-done' : ''}${failed ? ' is-error' : ''}`} key={job.id}>
            <span className="material-symbols-rounded" aria-hidden="true">
              {done ? 'check_circle' : failed ? 'close' : 'download'}
            </span>
            <div className="download-tray-text">
              <strong>{job.label}</strong>
              <span>
                {done
                  ? t('Available offline')
                  : failed
                    ? job.error
                    : pct === null ? t('Downloading…') : t('Downloading · {pct}%', { pct })}
              </span>
              {!done && !failed && (
                <span className="download-bar" aria-hidden="true">
                  <i style={{ width: pct === null ? '30%' : `${pct}%` }} className={pct === null ? 'is-unknown' : undefined} />
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
