// A decision, asked about piece by piece (`docs/inspecting.md`): its options
// grouped by intent and filtered, each score opened to its terms, the amounts
// of an option with ranges, and the debug overlay, which fetches an intent's
// explanation and the host calls of what is drawn.

import { useState } from 'react';
import type { Option } from '../core.ts';
import { refusalOf, type CallsAt, type IntentAnswer } from '../engine/inspect.ts';
import { choiceOf, type Choice, type DecisionInfo } from '../engine/session.ts';
import { show } from './Inline.tsx';
import { studio, useStudio } from './studio.ts';

/** Above this many options, the groups start folded, but for the chosen one's. */
const FOLDED_PAST = 30;

const paramsText = (params: Record<string, unknown>) => Object.entries(params).map(([name, value]) => `${name} ${show(value)}`).join(', ');

export const optionText = (option: Pick<Option, 'intent' | 'params'> & { values?: Record<string, number> | null }) => {
  const params = paramsText({ ...option.params, ...option.values });
  return params ? `${option.intent} ${params}` : option.intent;
};

/** A number short enough for a column. */
const short = (value: number) => String(Number(value.toFixed(4)));

const sameOption = (a: Choice, b: Choice) => a.intent === b.intent && JSON.stringify(a.params) === JSON.stringify(b.params);

/** The index of the option a fork is to choose, or -1. */
export const draftedIndex = (info: DecisionInfo, choose: Choice | undefined): number =>
  choose ? info.options.findIndex((option) => sameOption(option, choose)) : -1;

function Score({ parts, score }: { parts: NonNullable<DecisionInfo['parts']>[number]; score: number }) {
  const how = parts.terms.length === 0 ? 'The behavior scores this intent by nothing.'
    : parts.combine === 'sum' ? 'What the terms add is summed'
      : parts.combine === 'product' ? 'The curves are multiplied, each to its share of the weight'
        : 'The expression gives the value';
  return (
    <div className="score-parts">
      {parts.terms.length > 0 && (
        <table>
          <thead><tr><th>term</th><th>input</th><th>curve</th><th>weight</th><th title={parts.combine === 'product' ? 'to the score’s natural logarithm' : 'to the score'}>adds</th></tr></thead>
          <tbody>
            {parts.terms.map((term) => <tr key={term.name}><th>{term.name}</th><td>{short(term.input)}</td><td>{short(term.curved)}</td><td>{short(term.weight)}</td><td>{short(term.contribution)}</td></tr>)}
          </tbody>
        </table>
      )}
      {parts.goals.length > 0 && (
        <ul className="plain">{parts.goals.map((goal) => <li key={goal.name} className={goal.active ? '' : 'idle'}>goal {goal.name}: ×{short(goal.factor)}{goal.active ? '' : ', not active'}</li>)}</ul>
      )}
      <p className="hint">{how}{parts.goals.some((goal) => goal.active) ? ', then each active goal multiplies it' : ''}: {short(score)}.</p>
    </div>
  );
}

/** The options, under their intents in the order offered. A click drafts one for a fork. */
export function OptionList({ info }: { info: DecisionInfo }) {
  const draft = useStudio((state) => state.draft);
  const [filter, setFilter] = useState('');
  /** What the tester has folded or opened, over how each group starts. */
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const [opened, setOpened] = useState<number | null>(null);
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const best = info.scores ? Math.max(...info.scores) : null;
  const picked = draftedIndex(info, draft.choose);
  const chosen = info.options[info.chosen]?.intent;
  const groups = info.intents.map(({ intent, legal }) => {
    const members = info.options.flatMap((option, index) => {
      if (option.intent !== intent) return [];
      const choice = choiceOf(info, index);
      const text = optionText(choice);
      return words.every((word) => text.toLowerCase().includes(word)) ? [{ option, index, choice, text }] : [];
    });
    return { intent, legal, members, open: words.length > 0 || (folds[intent] ?? (info.options.length <= FOLDED_PAST || intent === chosen)) };
  }).filter((group) => group.members.length > 0);
  return (
    <>
      <input
        type="search" className="option-filter" aria-label="Filter options" placeholder="Filter by intent or parameter" value={filter}
        onChange={(event) => setFilter(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Escape' && filter) { event.stopPropagation(); setFilter(''); } }}
      />
      <div className="options" data-testid="options">
        {groups.length === 0 && <p className="hint">No option matches.</p>}
        {groups.map(({ intent, legal, members, open }) => (
          <div key={intent} className="option-group">
            <button className="group-head" aria-expanded={open} onClick={() => setFolds({ ...folds, [intent]: !open })}>
              {open ? '▾' : '▸'} {intent} <span className="hint">{members.length < legal ? `${members.length} of ${legal}` : legal}</span>
              {intent === chosen && <i> chosen</i>}
            </button>
            {open && members.map(({ option, index, choice, text }) => (
              <div key={index}>
                <div className="option-row">
                  <button className="score" aria-expanded={opened === index} aria-label={`Score of ${text}`} title="How this score comes about" disabled={!info.parts}
                    onClick={() => setOpened(opened === index ? null : index)}>
                    {info.scores ? info.scores[index].toFixed(info.scores[index] % 1 ? 1 : 0) : '·'}
                  </button>
                  <button className={`option${index === info.chosen ? ' chosen' : ''}${index === picked ? ' on' : ''}`} aria-pressed={index === picked} title="Choose this in a fork"
                    onClick={() => studio.setDraft({ ...draft, choose: index === picked ? undefined : choice })}>
                    <span className={best !== null && info.scores![index] === best ? 'best' : ''}>{text}</span>
                    {option.ranges && <span className="hint">{Object.entries(option.ranges).map(([name, range]) => `${name}: ${range.min} to ${range.max}${range.step ? ` in steps of ${range.step}` : ''}`).join(', ')}</span>}
                    {index === info.chosen && <i> chosen</i>}
                  </button>
                </div>
                {opened === index && info.parts && <Score parts={info.parts[index]} score={info.scores![index]} />}
              </div>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

/** Why the drafted amounts can't be chosen, by range; empty when they can. */
export function refusalsOf(info: DecisionInfo, choose: Choice | undefined): [string, string][] {
  const ranges = info.options[draftedIndex(info, choose)]?.ranges ?? {};
  return Object.entries(ranges).flatMap(([name, range]): [string, string][] => {
    const refusal = refusalOf(choose!.values?.[name] ?? Number.NaN, range);
    return refusal ? [[name, refusal]] : [];
  });
}

/** An input for each range of the drafted option, holding at first the value the list shows. */
export function Amounts({ info, choose }: { info: DecisionInfo; choose: Choice }) {
  const draft = useStudio((state) => state.draft);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const option = info.options[draftedIndex(info, choose)];
  if (!option?.ranges) return null;
  const refusals = Object.fromEntries(refusalsOf(info, choose));
  return (
    <>
      {Object.entries(option.ranges).map(([name, range]) => (
        <label key={name} className="amount">{name}
          <input type="number" aria-label={`Amount for ${name}`} aria-invalid={name in refusals} min={range.min} max={range.max} step={range.step ?? (range.type === 'int' ? 1 : 'any')}
            value={typed[name] ?? String(choose.values?.[name] ?? '')}
            onChange={(event) => {
              const text = event.target.value;
              setTyped({ ...typed, [name]: text });
              studio.setDraft({ ...draft, choose: { ...choose, values: { ...choose.values, [name]: text.trim() === '' ? Number.NaN : Number(text) } } });
            }}
          />
          <span className="hint">{range.min} to {range.max}</span>
          {name in refusals && <span className="refusal" role="alert">{name} {refusals[name]}</span>}
        </label>
      ))}
    </>
  );
}

type Asked = IntentAnswer | 'asking' | 'not offered' | { error: string };

/** The debug overlay's list (spec 8.1): intents, their candidates, legal ones first, each gate marked, and the host calls behind each. */
export function Overlay({ info, intents }: { info: DecisionInfo; intents: ReadonlySet<string> }) {
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, Asked>>({});
  const [name, setName] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const answered = (intent: string, answer: Asked) => setAnswers((held) => ({ ...held, [intent]: answer }));
  /** Opens an intent, and asks for its explanation the first time. */
  const ask = (intent: string) => {
    setOpen(intent);
    if (answers[intent] && !(typeof answers[intent] === 'object' && 'error' in answers[intent])) return;
    answered(intent, 'asking');
    studio.explain(intent)
      .then((answer) => answer !== undefined && answered(intent, answer ?? 'not offered'))
      .catch((error: Error) => answered(intent, { error: error.message }));
  };
  const draw = (key: string, intent: string, at: CallsAt) => {
    setPicked(key);
    studio.drawCalls(intent, at).catch((error: Error) => setNote(error.message));
  };
  const listed = [...new Set([...info.intents.map((held) => held.intent), ...Object.keys(answers)])];
  return (
    <div className="overlay-list">
      <form className="row ask" onSubmit={(event) => {
        event.preventDefault();
        const intent = name.trim();
        if (!intent) return;
        if (!intents.has(intent)) return setNote(`The ruleset has no intent “${intent}”.`);
        setNote(null);
        setName('');
        ask(intent);
      }}>
        <input aria-label="Ask about an intent" list="intents" placeholder="Any intent" value={name} onChange={(event) => setName(event.target.value)} />
        <datalist id="intents">{[...intents].map((intent) => <option key={intent} value={intent} />)}</datalist>
        <button type="submit" disabled={!name.trim()}>Ask</button>
        <button type="button" onClick={() => { setPicked(null); studio.clearOverlay(); }} title="Clear what the overlay draws">Clear</button>
      </form>
      {note && <p className="refusal" role="alert">{note}</p>}
      {listed.map((intent) => {
        const answer = answers[intent];
        const legal = info.intents.find((held) => held.intent === intent)?.legal;
        const held = typeof answer === 'object' && 'candidates' in answer ? answer : null;
        return (
          <div key={intent} className="intent" data-intent={intent}>
            <button className="intent-head" aria-expanded={open === intent} onClick={() => (open === intent ? setOpen(null) : ask(intent))}>
              {open === intent ? '▾' : '▸'} {intent} <span className="hint">
                {held ? `${held.legal} legal of ${held.legal + held.illegal}` : answer === 'not offered' ? 'not offered here' : legal ? `${legal} legal` : ''}
              </span>
            </button>
            {open === intent && answer === 'asking' && <p className="hint">Explaining…</p>}
            {open === intent && answer === 'not offered' && <p className="hint">This decision doesn’t offer {intent}.</p>}
            {open === intent && typeof answer === 'object' && 'error' in answer && <p className="refusal" role="alert">{answer.error}</p>}
            {open === intent && held && (
              <>
                {held.domains.map((domain, index) => domain.calls > 0 && (
                  <button key={`d${index}`} className={`candidate domain${picked === `${intent}:d${index}` ? ' on' : ''}`} title={paramsText(domain.given)}
                    onClick={() => draw(`${intent}:d${index}`, intent, { domain: index })}>
                    domain of <b>{domain.param}</b>{Object.keys(domain.given).length > 0 && ` given ${paramsText(domain.given)}`} · {domain.size} values · {domain.calls} host calls
                  </button>
                ))}
                {held.candidates.map((candidate, index) => {
                  const key = `${intent}:${index}`;
                  const unfolded = picked === key || !!picked?.startsWith(`${key}/`);
                  return (
                    <div key={key} className={`candidate${candidate.legal ? ' legal' : ''}${unfolded ? ' on' : ''}`}>
                      <button aria-expanded={unfolded} onClick={() => draw(key, intent, { candidate: index })}>
                        {candidate.legal ? '✓' : '✗'} {paramsText(candidate.params) || '(no params)'}
                      </button>
                      {unfolded && candidate.gates.map((gate, at) => (
                        <button key={at} className={`gate ${gate.result}${picked === `${key}/${at}` ? ' on' : ''}`} title={gate.error ?? `${gate.calls} host calls`}
                          onClick={() => draw(`${key}/${at}`, intent, { candidate: index, gate: at })}>
                          <i>{gate.result}</i> <code>{gate.source}</code>
                        </button>
                      ))}
                    </div>
                  );
                })}
                {held.candidates.length === 0 && <p className="hint">No candidate: a param’s domain was empty.</p>}
                {held.legal + held.illegal > held.candidates.length && <p className="hint">{held.legal + held.illegal - held.candidates.length} more candidates are not listed.</p>}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
