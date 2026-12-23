import type { Bundle } from '@ai-ladder/tools/bundle';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { cardsFromEvents } from './core/cards';
import { localDay } from './core/day';
import { computeProgress } from './core/progress';
import { db, latestProfile } from './core/store';
import { Glossary } from './screens/Glossary';
import { Home } from './screens/Home';
import { Lab } from './screens/Lab';
import { Lesson } from './screens/Lesson';
import { Onboarding } from './screens/Onboarding';
import { Placement } from './screens/Placement';
import { Profile } from './screens/Profile';
import { Quiz } from './screens/Quiz';
import { Review } from './screens/Review';
import { AppContext, findTerm } from './ui/context';
import { useRoute } from './ui/router';
import { TermSheet } from './ui/TermSheet';

export function App({ bundle }: { bundle: Bundle }) {
  const events = useLiveQuery(() => db.events.toArray());
  const [screen = '', id = ''] = useRoute();
  const [term, setTerm] = useState<{ id: string; anchor?: DOMRect }>();
  const today = localDay(new Date());
  const onboarded = events && Boolean(latestProfile(events));

  // Braces matter: scrollTo returns a Promise in current Chrome, and React would call it as cleanup.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen, id, onboarded]);

  const state = useMemo(() => {
    if (!events) return null;
    return {
      bundle,
      events,
      cards: cardsFromEvents(events, bundle),
      progress: computeProgress(events, today),
      openTerm: (termId: string, anchor?: DOMRect) => setTerm({ id: termId, anchor }),
      termName: (termId: string) => findTerm(bundle, termId)?.term ?? termId,
    };
  }, [bundle, events, today]);

  if (!state) return null;
  if (!onboarded)
    return <Onboarding bundle={bundle} signIn={screen === 'profile' ? id : undefined} />;

  const lesson = bundle.lessons.find((l) => l.id === id);
  const lab = bundle.labs.find((l) => l.id === id);
  const placement = bundle.placements.find((p) => String(p.phase) === id);
  const focused =
    ((screen === 'lesson' || screen === 'quiz') && lesson) ||
    (screen === 'lab' && lab) ||
    (screen === 'placement' && placement);
  return (
    <AppContext value={state}>
      {screen === 'lesson' && lesson ? (
        <Lesson key={id} lesson={lesson} />
      ) : screen === 'quiz' && lesson ? (
        <Quiz key={id} lesson={lesson} />
      ) : screen === 'lab' && lab ? (
        <Lab key={id} lab={lab} />
      ) : screen === 'placement' && placement ? (
        <Placement key={id} test={placement} />
      ) : screen === 'review' ? (
        <Review />
      ) : screen === 'glossary' ? (
        <Glossary />
      ) : screen === 'profile' ? (
        <Profile signIn={id} />
      ) : (
        <Home />
      )}
      {!focused && screen !== 'review' && (
        <nav className="tabs" aria-label="Розділи">
          {[
            ['', 'Головна'],
            ['glossary', 'Словник'],
            ['profile', 'Профіль'],
          ].map(([path, label]) => (
            <a key={path} href={`#/${path}`} aria-current={screen === path ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
      )}
      {term && <TermSheet key={term.id} {...term} onClose={() => setTerm(undefined)} />}
    </AppContext>
  );
}
