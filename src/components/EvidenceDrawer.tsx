import { useState } from 'react';
import { Database, ExternalLink, FileText, Quote, ShieldCheck } from 'lucide-react';
import { useApp } from '@/store/AppStore';
import { Drawer, Badge, ProvenanceBadge, SourceStatusBadge, EmptyState, Callout } from '@/components/ui';
import { provenanceOfFact, sourceById as bpSourceById } from '@/domain/bpFacts';
import { factValueText } from '@/domain/factFormat';
import { fmtDate, fmtDateTime } from '@/domain/format';

export function EvidenceDrawer() {
  const { evidence, closeEvidence, state } = useApp();
  const [showAllFacts, setShowAllFacts] = useState(false);

  const sourceId = evidence?.sourceId ?? '';
  const source = state.sources.find((s) => s.id === sourceId) ?? bpSourceById(sourceId);
  const facts = state.facts.filter((f) => f.sourceId === sourceId);
  const visibleFacts = showAllFacts ? facts : facts.slice(0, 12);
  const isModel = sourceId === 'EDI_MODEL' || sourceId === 'EDI_REGISTRY';

  return (
    <Drawer
      open={Boolean(evidence)}
      onClose={closeEvidence}
      title="Evidence & source"
      subtitle={source ? source.name : isModel ? 'EDI calculation / registry' : 'Source record'}
      widthClass="w-full sm:w-[460px]"
    >
      {!evidence ? null : isModel || !source ? (
        <div className="space-y-3 p-4">
          {isModel ? (
            <>
              <Callout tone="amber" icon={<Database size={15} />} title="Model-generated or registry record">
                This item was produced by the EDI prototype itself — either the deterministic financial engine, an auto-detected insight rule, or the
                data registry status. It is not a BP disclosure. Calculations are reproducible from the assumptions shown on the relevant page and the
                methodology documented in the Scenario Lab and README.
              </Callout>
              {evidence.quote ? (
                <div className="card-2 p-3 text-[12.5px] leading-relaxed text-ink/90">
                  <p className="kicker mb-1">Detail</p>
                  {evidence.quote}
                </div>
              ) : null}
            </>
          ) : (
            <EmptyState
              icon={<FileText size={18} />}
              title="Source record not found"
              body={`No registry entry exists for “${sourceId}”. EDI never fabricates a source or citation.`}
            />
          )}
        </div>
      ) : (
        <div className="space-y-4 p-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[14px] font-semibold text-ink">{source.datasetTitle}</h3>
              <SourceStatusBadge status={source.status} />
            </div>
            <p className="mt-1 text-[12px] text-muted">
              {source.owner} · {source.category} · {source.type}
            </p>
          </div>

          {evidence.section || evidence.period || evidence.quote ? (
            <div className="card-2 p-3">
              <p className="kicker mb-1.5">Cited location</p>
              <p className="text-[12.5px] text-ink">
                {[evidence.section, evidence.period].filter(Boolean).join(' · ') || source.datasetTitle}
              </p>
              {evidence.quote ? (
                <div className="mt-2 flex items-start gap-2 border-l-2 border-[var(--c-teal)] pl-2.5 text-[12.5px] leading-relaxed text-muted">
                  <Quote size={13} className="mt-0.5 shrink-0 text-teal" />
                  <span>{evidence.quote}</span>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3 text-[12px]">
            <div>
              <p className="kicker">Last publication</p>
              <p className="mt-0.5 text-muted">{fmtDate(source.lastPublication)}</p>
            </div>
            <div>
              <p className="kicker">Last successful refresh</p>
              <p className="mt-0.5 text-muted">{fmtDateTime(source.lastSuccessfulRefresh)}</p>
            </div>
            <div>
              <p className="kicker">Update frequency</p>
              <p className="mt-0.5 text-muted">{source.updateFrequency}</p>
            </div>
            <div>
              <p className="kicker">Reporting lag</p>
              <p className="mt-0.5 text-muted">{source.reportingLag}</p>
            </div>
            <div>
              <p className="kicker">Extracted facts</p>
              <p className="mt-0.5 text-muted">
                {source.extractedFacts} facts · {source.indexedDocuments} indexed document{source.indexedDocuments === 1 ? '' : 's'}
              </p>
            </div>
            <div>
              <p className="kicker">Access requirements</p>
              <p className="mt-0.5 text-muted">{source.accessRequirements}</p>
            </div>
          </div>

          <div className="card-2 p-3 text-[12px] leading-relaxed">
            <p className="kicker mb-1">Coverage limitations</p>
            <p className="text-muted">{source.coverageLimitations}</p>
            <p className="kicker mb-1 mt-2.5">Licence / terms</p>
            <p className="text-muted">{source.licenseTerms}</p>
            <p className="kicker mb-1 mt-2.5">Snapshot status</p>
            <p className="text-muted">{source.snapshotNote}</p>
            {source.availableMetrics.length > 0 ? (
              <>
                <p className="kicker mb-1 mt-2.5">Available metrics</p>
                <div className="flex flex-wrap gap-1">
                  {source.availableMetrics.map((m) => (
                    <span key={m} className="rounded-md border border-line bg-panel px-1.5 py-0.5 text-[11px] text-muted">
                      {m}
                    </span>
                  ))}
                </div>
              </>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            <a className="btn btn-primary btn-sm" href={source.url} target="_blank" rel="noreferrer">
              Open public source
              <ExternalLink size={13} />
            </a>
            <a className="btn btn-secondary btn-sm" href={source.url} target="_blank" rel="noreferrer">
              <ShieldCheck size={13} />
              Verify at origin
            </a>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="section-title !text-[13px]">Facts loaded from this source ({facts.length})</p>
              {evidence.period ? <Badge tone="sky">{evidence.period}</Badge> : null}
            </div>
            {facts.length === 0 ? (
              <p className="text-[12px] text-faint">No structured facts are loaded from this source in the current workspace.</p>
            ) : (
              <div className="space-y-2">
                {visibleFacts.map((f) => (
                  <div key={f.id} className="card-2 p-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="text-[12.5px] font-medium leading-snug text-ink">{f.metricName}</p>
                      <span className="tnum shrink-0 text-[12.5px] font-semibold text-ink">{factValueText(f)}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <ProvenanceBadge kind={provenanceOfFact(f)} />
                      <span className="text-[11px] text-faint">{f.periodLabel}</span>
                      {f.verification === 'verified' ? (
                        <span className="text-[11px] text-teal">verified</span>
                      ) : f.verification === 'needs_review' ? (
                        <span className="text-[11px] text-amber">needs review</span>
                      ) : (
                        <span className="text-[11px] text-faint">unverified</span>
                      )}
                    </div>
                    {f.notes ? <p className="mt-1.5 text-[11.5px] leading-snug text-muted">{f.notes}</p> : null}
                    {f.accountingBasis ? <p className="mt-1 text-[11px] leading-snug text-faint">Basis: {f.accountingBasis}</p> : null}
                  </div>
                ))}
                {facts.length > 12 ? (
                  <button type="button" className="text-[12px] font-medium text-lime hover:underline" onClick={() => setShowAllFacts((v) => !v)}>
                    {showAllFacts ? 'Show fewer facts' : `Show all ${facts.length} facts`}
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
}
