import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowUpRight, Calculator, CheckCircle2, Database, ExternalLink, MessageSquareText, Quote, Send, ShieldAlert, Sparkles } from 'lucide-react';
import clsx from 'clsx';
import { useApp } from '@/store/AppStore';
import { answerQuestion, NOT_AVAILABLE_TEXT, SUGGESTED_QUESTIONS, type AssistantContext } from '@/domain/assistant';
import type { AssistantResponse } from '@/types/models';
import { Badge, Button, Drawer, type Tone } from '@/components/ui';

interface Turn {
  id: string;
  question: string;
  response: AssistantResponse;
}

const TYPE_META: Record<AssistantResponse['answerType'], { label: string; tone: Tone; icon: React.ReactNode }> = {
  factual: { label: 'PUBLIC FACT · verified data', tone: 'teal', icon: <CheckCircle2 size={12} /> },
  guidance: { label: 'PUBLIC GUIDANCE · not an achieved result', tone: 'sky', icon: <Sparkles size={12} /> },
  modeled: { label: 'MODEL OUTPUT · demo / engine', tone: 'amber', icon: <Calculator size={12} /> },
  limitation: { label: 'LIMITATION · no verified data', tone: 'muted', icon: <ShieldAlert size={12} /> },
};

export function AssistantPanel() {
  const { state, assistantOpen, closeAssistant, assistantRequest, openEvidence, toast } = useApp();
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(true);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastNonce = useRef(0);

  const ctx: AssistantContext = {
    facts: state.facts,
    projects: state.projects,
    scenarios: state.scenarios,
    decisions: state.decisions,
    bpLab: state.bpLab,
  };
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  function ask(raw: string) {
    const question = raw.trim();
    if (!question) return;
    const response = answerQuestion(question, ctxRef.current);
    setTurns((prev) => [...prev, { id: `${response.id}-${prev.length}`, question, response }]);
    setInput('');
  }
  const askRef = useRef(ask);
  askRef.current = ask;

  // Questions pushed in from elsewhere (guided demo, empty-state prompts, deep links).
  useEffect(() => {
    if (!assistantRequest || assistantRequest.nonce === lastNonce.current) return;
    lastNonce.current = assistantRequest.nonce;
    setTurns((prev) => [
      ...prev,
      {
        id: `${assistantRequest.nonce}-${prev.length}`,
        question: assistantRequest.question,
        response: answerQuestion(assistantRequest.question, ctxRef.current),
      },
    ]);
  }, [assistantRequest]);

  useEffect(() => {
    if (assistantOpen) {
      const t = window.setTimeout(() => bottomRef.current?.scrollIntoView({ block: 'end' }), 60);
      return () => window.clearTimeout(t);
    }
  }, [assistantOpen, turns.length]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    ask(input);
    inputRef.current?.focus();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      ask(input);
    }
  }

  return (
    <Drawer
      open={assistantOpen}
      onClose={closeAssistant}
      title="Energy Analyst"
      subtitle={
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <Badge tone="teal">LOCAL · DETERMINISTIC</Badge>
          <span>Grounded in loaded public BP records and the EDI model. No external AI service.</span>
        </span>
      }
      widthClass="w-full sm:w-[480px]"
      footer={
        <form onSubmit={onSubmit}>
          <label htmlFor="assistant-input" className="sr-only">
            Ask the Energy Analyst
          </label>
          <div className="flex items-end gap-2">
            <textarea
              id="assistant-input"
              ref={inputRef}
              rows={2}
              className="input min-h-[44px] flex-1 resize-none"
              placeholder="Ask about verified BP facts, strategy targets, demo scenarios or the hypothetical decision lab…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <Button type="submit" variant="primary" icon={<Send size={14} />} disabled={!input.trim()} aria-label="Send question">
              Ask
            </Button>
          </div>
          <p className="mt-1.5 text-[10.5px] leading-snug text-faint">
            Answers use only the verified public snapshot (28 Dec 2026), demonstration portfolio data and the EDI engine. EDI never invents citations or
            unreleased BP information. Not investment advice.
          </p>
        </form>
      }
    >
      <div className="space-y-4 p-4">
        {turns.length === 0 ? (
          <div className="card-2 p-3.5">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--c-teal-soft)] text-teal">
                <MessageSquareText size={15} />
              </span>
              <div className="text-[12.5px] leading-relaxed text-muted">
                <p className="font-semibold text-ink">Ask a question in plain language.</p>
                <p className="mt-1">
                  I answer factual questions from the verified public BP snapshot with source citations, model questions from the demonstration portfolio
                  and hypothetical decision lab, and I will tell you plainly when information is not available rather than guessing.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11.5px] text-faint">{turns.length} question{turns.length === 1 ? '' : 's'} this session</p>
            <div className="flex items-center gap-2">
              <button type="button" className="text-[11.5px] font-medium text-lime hover:underline" onClick={() => setShowSuggestions((v) => !v)}>
                {showSuggestions ? 'Hide suggestions' : 'Show suggestions'}
              </button>
              <button type="button" className="text-[11.5px] font-medium text-muted hover:text-ink hover:underline" onClick={() => setTurns([])}>
                Clear conversation
              </button>
            </div>
          </div>
        )}

        {showSuggestions || turns.length === 0 ? (
          <div className="space-y-2.5">
            {SUGGESTED_QUESTIONS.map((group) => (
              <div key={group.category}>
                <p className="kicker mb-1.5">{group.category}</p>
                <div className="flex flex-wrap gap-1.5">
                  {group.questions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => ask(q)}
                      className="rounded-full border border-line bg-panel2 px-2.5 py-1 text-left text-[11.5px] leading-snug text-muted transition-colors hover:border-[var(--c-lime)]/50 hover:text-ink"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {turns.map((turn) => {
          const r = turn.response;
          const meta = TYPE_META[r.answerType];
          return (
            <div key={turn.id} className="space-y-2">
              <div className="flex justify-end">
                <p className="max-w-[88%] rounded-xl rounded-br-sm bg-[var(--c-lime-soft)] px-3 py-2 text-[12.5px] font-medium leading-snug text-ink">
                  {turn.question}
                </p>
              </div>
              <div className="card-2 space-y-3 p-3.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={meta.tone} icon={meta.icon}>
                    {meta.label}
                  </Badge>
                  {r.reportingPeriod ? <Badge tone="muted">Period: {r.reportingPeriod}</Badge> : null}
                </div>

                <p className="whitespace-pre-line text-[13px] leading-relaxed text-ink">{r.answer}</p>

                {r.metrics.length > 0 ? (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {r.metrics.map((m, i) => (
                      <div key={`${m.label}-${i}`} className="rounded-lg border border-line bg-panel px-2.5 py-2">
                        <p className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">{m.label}</p>
                        <p className="tnum mt-0.5 text-[13px] font-semibold text-ink">{m.value}</p>
                        {m.comparison ? <p className="tnum mt-0.5 text-[11px] text-muted">{m.comparison}</p> : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                {r.calculation ? (
                  <div className="rounded-lg border border-line bg-bg px-2.5 py-2">
                    <p className="kicker mb-1">Calculation</p>
                    <p className="whitespace-pre-line font-mono text-[11.5px] leading-relaxed text-ink/90">{r.calculation}</p>
                  </div>
                ) : null}

                {r.evidence.length > 0 ? (
                  <div>
                    <p className="kicker mb-1.5 flex items-center gap-1">
                      <Quote size={11} /> Evidence
                    </p>
                    <ul className="space-y-1.5">
                      {r.evidence.map((ev, i) => (
                        <li key={`${ev.sourceId}-${i}`}>
                          <button
                            type="button"
                            onClick={() => openEvidence(ev)}
                            className="group flex w-full items-start gap-2 rounded-lg border border-line bg-panel px-2.5 py-2 text-left transition-colors hover:border-[var(--c-teal)]/50"
                          >
                            <ExternalLink size={12} className="mt-0.5 shrink-0 text-teal" />
                            <span className="min-w-0 flex-1">
                              <span className="block text-[12px] font-medium leading-snug text-ink group-hover:underline">{ev.title}</span>
                              <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                                {[ev.section, ev.period].filter(Boolean).join(' · ') || ev.sourceId}
                              </span>
                              {ev.quote ? <span className="mt-1 block text-[11px] italic leading-snug text-faint">“{ev.quote}”</span> : null}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {r.limitations.length > 0 ? (
                  <div className="rounded-lg border border-[var(--c-amber)]/25 bg-[var(--c-amber-soft)] px-2.5 py-2">
                    <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-amber">
                      <AlertTriangle size={11} /> Limitations & assumptions
                    </p>
                    <ul className="list-disc space-y-0.5 pl-4 text-[11.5px] leading-snug text-ink/90">
                      {r.limitations.map((l, i) => (
                        <li key={i}>{l}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {r.actions.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {r.actions.map((a) => (
                      <Button
                        key={a.route + a.label}
                        size="sm"
                        variant="secondary"
                        icon={<ArrowUpRight size={13} />}
                        onClick={() => {
                          closeAssistant();
                          navigate(a.route);
                        }}
                      >
                        {a.label}
                      </Button>
                    ))}
                  </div>
                ) : null}

                {r.followUps.length > 0 ? (
                  <div>
                    <p className="kicker mb-1.5">Follow-up questions</p>
                    <div className="flex flex-wrap gap-1.5">
                      {r.followUps.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => ask(q)}
                          className="rounded-full border border-line bg-panel px-2.5 py-1 text-left text-[11.5px] leading-snug text-muted transition-colors hover:border-[var(--c-lime)]/50 hover:text-ink"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {r.answerType === 'limitation' && r.answer.includes(NOT_AVAILABLE_TEXT) ? (
                  <p className="flex items-start gap-1.5 text-[11px] leading-snug text-faint">
                    <Database size={12} className="mt-0.5 shrink-0" />
                    Nothing was fabricated to fill this gap. Try asking about a period, metric or document that is loaded in the snapshot.
                  </p>
                ) : null}
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>
    </Drawer>
  );
}

/** Small helper so pages can open the assistant with a prefilled question. */
export function useAskAssistant() {
  const { openAssistant, toast } = useApp();
  return (question?: string) => {
    openAssistant(question);
    if (!question) toast('Energy Analyst opened. Ask a question or pick a suggestion.', 'info');
  };
}

export const assistantChipClass = clsx('rounded-full border border-line bg-panel2 px-2.5 py-1 text-[11.5px] text-muted hover:text-ink');
