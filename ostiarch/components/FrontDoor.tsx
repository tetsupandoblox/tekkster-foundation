// The front door every tekkster.works app shares (Ostiarch's Hall of light, 25 Dec 2026). It only draws: the sign-in button
// and everything it does stay the app's own (children). Decoration is hidden from screen readers; the words say it all.
// light: the app's own tint. Ostiarch has none (white), Palimpath candle, Palingaea sea.
// SUNSET(front-door-in-foundation): copied into each app for now. When the foundation carries it, this copy goes.
import type { ReactNode } from 'react';
import styles from './front-door.module.css';

export default function FrontDoor({ mark, light, name, line, about, small, links, children }: {
  mark: ReactNode; light?: 'candle' | 'sea'; name: string; line?: string; about: ReactNode; small?: ReactNode; links?: ReactNode; children: ReactNode;
}) {
  return (
    <main className={light ? `${styles.hall} ${styles[light]}` : styles.hall} data-front-door>
      <div className={styles.door} aria-hidden="true">
        <div className={styles.bloom} />
        <div className={styles.opening}>
          <div className={styles.lit} />
          <div className={styles.mark}>{mark}</div>
          <div className={`${styles.pane} ${styles.left}`}><div className={styles.etched}>{mark}</div></div>
          <div className={`${styles.pane} ${styles.right}`}><div className={styles.etched}>{mark}</div></div>
          <div className={styles.seam} />
        </div>
        <div className={styles.spill} />
      </div>
      <h1 className={styles.name}>{name}</h1>
      {line && <p className={styles.line}>{line}</p>}
      <p className={styles.about}>{about}</p>
      <div className={styles.actions}>{children}</div>
      {small && <p className={styles.small}>{small}</p>}
      {links && <p className={styles.links}>{links}</p>}
    </main>
  );
}
