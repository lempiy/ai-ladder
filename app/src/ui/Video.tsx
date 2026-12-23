import type { BundleLesson } from '@ai-ladder/tools/bundle';
import { useState } from 'react';

type Fragment = NonNullable<BundleLesson['video']>;

const player = (v: Fragment) =>
  `https://www.youtube-nocookie.com/embed/${v.youtube_id}?${new URLSearchParams({
    start: String(v.start),
    end: String(v.end),
    autoplay: '1',
    playsinline: '1',
    rel: '0',
    cc_load_policy: '1',
    hl: 'uk',
  })}`;

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** Nothing is requested from YouTube until the learner asks for the video. */
export function Video({ video }: { video?: Fragment }) {
  const [state, setState] = useState<'closed' | 'playing' | 'offline'>('closed');
  if (!video) return null;
  return (
    <section className="card video" aria-labelledby="video-title">
      <h2 id="video-title">Відеофрагмент, {clock(video.end - video.start)}</h2>
      <p>{video.focus}</p>
      {state === 'playing' ? (
        <iframe
          src={player(video)}
          title={video.title}
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      ) : (
        <button
          type="button"
          className="btn wide"
          onClick={() => setState(navigator.onLine ? 'playing' : 'offline')}
        >
          Дивитися
        </button>
      )}
      <p role="status">{state === 'offline' && 'Для відео потрібен інтернет.'}</p>
      <p className="muted small">
        {video.channel}, англійською.{' '}
        <a
          href={`https://youtu.be/${video.youtube_id}?t=${video.start}`}
          target="_blank"
          rel="noreferrer"
        >
          {video.title}
        </a>
      </p>
    </section>
  );
}
