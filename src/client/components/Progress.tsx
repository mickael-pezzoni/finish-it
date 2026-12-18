export function Progress({ done, doing, total }: { done: number; doing: number; total: number }) {
  const pct = (n: number) => (total ? (n / total) * 100 : 0);
  return (
    <div className="progress" role="img" aria-label={`${done} sur ${total} tâches faites`}>
      <span className="bar done" style={{ width: `${pct(done)}%` }} />
      <span className="bar doing" style={{ width: `${pct(doing)}%` }} />
    </div>
  );
}
