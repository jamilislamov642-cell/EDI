import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import clsx from 'clsx';
import { Button, Field, Modal } from '@/components/ui';
import { ASSET_TYPES, PROJECT_STATUSES, REGIONS, type AssetType, type Project, type ProjectStatus, type RegionId } from '@/types/models';
import { validateProjectInput, type ProjectInput } from '@/store/factories';
import { fmtUsdM } from '@/domain/format';

export interface ProjectFormModalProps {
  open: boolean;
  onClose: () => void;
  mode: 'create' | 'edit';
  project?: Project;
  onSubmit: (input: ProjectInput) => void;
}

interface FormState {
  name: string;
  region: RegionId;
  country: string;
  assetType: AssetType;
  status: ProjectStatus;
  capitalCost: string;
  annualOperatingCost: string;
  annualOutputMWh: string;
  energyPricePerMWh: string;
  emissionsFactor: string;
  startYear: string;
  analysisYears: string;
  discountRatePct: string;
  opexInflationPct: string;
  carbonPrice: string;
  description: string;
  sponsor: string;
}

const DEFAULTS: FormState = {
  name: '',
  region: 'Europe',
  country: '',
  assetType: 'Solar',
  status: 'Proposal',
  capitalCost: '640',
  annualOperatingCost: '14',
  annualOutputMWh: '1100000',
  energyPricePerMWh: '68',
  emissionsFactor: '0.02',
  startYear: '2028',
  analysisYears: '20',
  discountRatePct: '8',
  opexInflationPct: '2',
  carbonPrice: '30',
  description: '',
  sponsor: '',
};

function fromProject(p: Project): FormState {
  return {
    name: p.name,
    region: p.region,
    country: p.country,
    assetType: p.assetType,
    status: p.status,
    capitalCost: String(p.capitalCost),
    annualOperatingCost: String(p.annualOperatingCost),
    annualOutputMWh: String(p.annualOutputMWh),
    energyPricePerMWh: String(p.energyPricePerMWh),
    emissionsFactor: String(p.emissionsFactor),
    startYear: String(p.startYear),
    analysisYears: String(p.analysisYears),
    discountRatePct: String(Number((p.discountRate * 100).toFixed(4))),
    opexInflationPct: String(Number(((p.opexInflation ?? 0.02) * 100).toFixed(4))),
    carbonPrice: String(p.carbonPrice ?? 30),
    description: p.description,
    sponsor: p.sponsor,
  };
}

const num = (s: string): number => (s.trim() === '' ? NaN : Number(s));

function toInput(f: FormState): ProjectInput {
  return {
    name: f.name.trim(),
    region: f.region,
    country: f.country.trim(),
    assetType: f.assetType,
    status: f.status,
    capitalCost: num(f.capitalCost),
    annualOperatingCost: num(f.annualOperatingCost),
    annualOutputMWh: num(f.annualOutputMWh),
    energyPricePerMWh: num(f.energyPricePerMWh),
    emissionsFactor: num(f.emissionsFactor),
    startYear: num(f.startYear),
    analysisYears: num(f.analysisYears),
    discountRate: f.discountRatePct.trim() === '' ? NaN : Number(f.discountRatePct) / 100,
    opexInflation: f.opexInflationPct.trim() === '' ? undefined : Number(f.opexInflationPct) / 100,
    carbonPrice: f.carbonPrice.trim() === '' ? undefined : Number(f.carbonPrice),
    description: f.description.trim(),
    sponsor: f.sponsor.trim(),
  };
}

/** Field-level checks mirror the authoritative validateProjectInput rules for inline cues. */
function fieldErrors(f: FormState): Partial<Record<keyof FormState, string>> {
  const e: Partial<Record<keyof FormState, string>> = {};
  if (f.name.trim().length < 3) e.name = 'At least 3 characters.';
  if (f.country.trim().length < 2) e.country = 'Country is required.';
  const capex = num(f.capitalCost);
  if (!Number.isFinite(capex) || capex <= 0 || capex > 100000) e.capitalCost = 'Greater than 0 and at most 100,000 USD m.';
  const opex = num(f.annualOperatingCost);
  if (!Number.isFinite(opex) || opex < 0) e.annualOperatingCost = 'Cannot be negative.';
  const out = num(f.annualOutputMWh);
  if (!Number.isFinite(out) || out <= 0) e.annualOutputMWh = 'Must be greater than 0.';
  const price = num(f.energyPricePerMWh);
  if (!Number.isFinite(price) || price <= 0) e.energyPricePerMWh = 'Must be greater than 0.';
  const ef = num(f.emissionsFactor);
  if (!Number.isFinite(ef) || ef < 0 || ef > 2) e.emissionsFactor = 'Between 0 and 2 tCO2e/MWh.';
  const sy = num(f.startYear);
  if (!Number.isInteger(sy) || sy < 2025 || sy > 2045) e.startYear = 'Whole year, 2025–2045.';
  const ay = num(f.analysisYears);
  if (!Number.isInteger(ay) || ay < 1 || ay > 40) e.analysisYears = 'Whole years, 1–40.';
  const dr = f.discountRatePct.trim() === '' ? NaN : Number(f.discountRatePct);
  if (!Number.isFinite(dr) || dr < 0 || dr > 40) e.discountRatePct = 'Between 0% and 40%.';
  if (f.opexInflationPct.trim() !== '') {
    const oi = Number(f.opexInflationPct);
    if (!Number.isFinite(oi) || oi < 0 || oi > 20) e.opexInflationPct = 'Between 0% and 20%.';
  }
  if (f.carbonPrice.trim() !== '') {
    const cp = Number(f.carbonPrice);
    if (!Number.isFinite(cp) || cp < 0) e.carbonPrice = 'Cannot be negative.';
  }
  return e;
}

function Row({ children, cols = 2 }: { children: React.ReactNode; cols?: 2 | 3 }) {
  return <div className={clsx('grid grid-cols-1 gap-3', cols === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3')}>{children}</div>;
}

export function ProjectFormModal({ open, onClose, mode, project, onSubmit }: ProjectFormModalProps) {
  const [form, setForm] = useState<FormState>(() => (project ? fromProject(project) : DEFAULTS));
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(project ? fromProject(project) : DEFAULTS);
      setTouched(false);
    }
  }, [open, project]);

  const errors = useMemo(() => fieldErrors(form), [form]);
  const hasErrors = Object.keys(errors).length > 0;
  const input = useMemo(() => toInput(form), [form]);
  const summaryError = hasErrors ? validateProjectInput(input) : null;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((prev) => ({ ...prev, [key]: value }));
  const show = (key: keyof FormState) => (touched ? errors[key] : undefined);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    const err = validateProjectInput(input);
    if (err) return;
    onSubmit(input);
  }

  const previewCapex = num(form.capitalCost);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'create' ? 'Add demonstration project' : `Edit ${project?.name ?? 'project'}`}
      description="Synthetic demonstration data only. Do not enter confidential or real asset economics — everything here is stored locally in your browser workspace."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="project-form">
            {mode === 'create' ? 'Add project' : 'Save changes'}
          </Button>
        </>
      }
    >
      <form id="project-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        {summaryError && touched ? (
          <div className="flex items-start gap-2 rounded-xl border border-[rgba(240,113,120,0.34)] bg-[var(--c-rose-soft)] px-3 py-2 text-[12px] text-rose" role="alert">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>{summaryError}</span>
          </div>
        ) : null}

        <Row>
          <Field label="Project name" htmlFor="pf-name" error={show('name')} className="sm:col-span-2">
            <input id="pf-name" className="input" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. North Sea Wind Phase 2" aria-invalid={Boolean(show('name'))} autoComplete="off" />
          </Field>
          <Field label="Country" htmlFor="pf-country" error={show('country')}>
            <input id="pf-country" className="input" value={form.country} onChange={(e) => set('country', e.target.value)} placeholder="e.g. United Kingdom" aria-invalid={Boolean(show('country'))} autoComplete="off" />
          </Field>
        </Row>

        <Row cols={3}>
          <Field label="Region" htmlFor="pf-region">
            <select id="pf-region" className="input" value={form.region} onChange={(e) => set('region', e.target.value as RegionId)}>
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Asset type" htmlFor="pf-type">
            <select id="pf-type" className="input" value={form.assetType} onChange={(e) => set('assetType', e.target.value as AssetType)}>
              {ASSET_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Status" htmlFor="pf-status">
            <select id="pf-status" className="input" value={form.status} onChange={(e) => set('status', e.target.value as ProjectStatus)}>
              {PROJECT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </Field>
        </Row>

        <div>
          <p className="kicker mb-2">Capital and operating economics</p>
          <Row cols={3}>
            <Field label="Capital cost (USD m)" htmlFor="pf-capex" error={show('capitalCost')}>
              <input id="pf-capex" type="number" className="input tnum" value={form.capitalCost} onChange={(e) => set('capitalCost', e.target.value)} aria-invalid={Boolean(show('capitalCost'))} />
            </Field>
            <Field label="Annual operating cost (USD m)" htmlFor="pf-opex" error={show('annualOperatingCost')}>
              <input id="pf-opex" type="number" className="input tnum" value={form.annualOperatingCost} onChange={(e) => set('annualOperatingCost', e.target.value)} aria-invalid={Boolean(show('annualOperatingCost'))} />
            </Field>
            <Field label="Annual output (MWh)" htmlFor="pf-output" error={show('annualOutputMWh')} hint="Energy delivered per year.">
              <input id="pf-output" type="number" className="input tnum" value={form.annualOutputMWh} onChange={(e) => set('annualOutputMWh', e.target.value)} aria-invalid={Boolean(show('annualOutputMWh'))} />
            </Field>
            <Field label="Energy price (USD/MWh)" htmlFor="pf-price" error={show('energyPricePerMWh')}>
              <input id="pf-price" type="number" className="input tnum" value={form.energyPricePerMWh} onChange={(e) => set('energyPricePerMWh', e.target.value)} aria-invalid={Boolean(show('energyPricePerMWh'))} />
            </Field>
            <Field label="Emissions factor (tCO2e/MWh)" htmlFor="pf-ef" error={show('emissionsFactor')} hint="Operational emissions only; 0–2.">
              <input id="pf-ef" type="number" step="0.01" className="input tnum" value={form.emissionsFactor} onChange={(e) => set('emissionsFactor', e.target.value)} aria-invalid={Boolean(show('emissionsFactor'))} />
            </Field>
            <Field label="Carbon price (USD/tCO2e)" htmlFor="pf-carbon" error={show('carbonPrice')}>
              <input id="pf-carbon" type="number" className="input tnum" value={form.carbonPrice} onChange={(e) => set('carbonPrice', e.target.value)} aria-invalid={Boolean(show('carbonPrice'))} />
            </Field>
          </Row>
        </div>

        <div>
          <p className="kicker mb-2">Timing and valuation</p>
          <Row cols={3}>
            <Field label="Start year" htmlFor="pf-start" error={show('startYear')} hint="Investment year (year 0).">
              <input id="pf-start" type="number" className="input tnum" value={form.startYear} onChange={(e) => set('startYear', e.target.value)} aria-invalid={Boolean(show('startYear'))} />
            </Field>
            <Field label="Analysis horizon (years)" htmlFor="pf-years" error={show('analysisYears')} hint="Operating years modeled, 1–40.">
              <input id="pf-years" type="number" className="input tnum" value={form.analysisYears} onChange={(e) => set('analysisYears', e.target.value)} aria-invalid={Boolean(show('analysisYears'))} />
            </Field>
            <Field label="Discount rate (%)" htmlFor="pf-disc" error={show('discountRatePct')}>
              <input id="pf-disc" type="number" step="0.1" className="input tnum" value={form.discountRatePct} onChange={(e) => set('discountRatePct', e.target.value)} aria-invalid={Boolean(show('discountRatePct'))} />
            </Field>
            <Field label="Opex inflation (% per year)" htmlFor="pf-infl" error={show('opexInflationPct')}>
              <input id="pf-infl" type="number" step="0.1" className="input tnum" value={form.opexInflationPct} onChange={(e) => set('opexInflationPct', e.target.value)} aria-invalid={Boolean(show('opexInflationPct'))} />
            </Field>
            <Field label="Sponsor" htmlFor="pf-sponsor" hint="Free text, shown on the project page.">
              <input id="pf-sponsor" className="input" value={form.sponsor} onChange={(e) => set('sponsor', e.target.value)} placeholder="EDI Demo Portfolio" autoComplete="off" />
            </Field>
          </Row>
        </div>

        <Field label="Description" htmlFor="pf-desc" hint={`${form.description.length}/400 characters`}>
          <textarea id="pf-desc" className="input min-h-[74px] resize-y" maxLength={400} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Short description of the demonstration asset." />
        </Field>

        <p className="text-[11.5px] leading-snug text-faint">
          {Number.isFinite(previewCapex) && previewCapex > 0 ? `Capital requirement at year 0: ${fmtUsdM(previewCapex)}. ` : ''}
          Base NPV, payback and emissions are computed by the deterministic financial engine from these inputs. Status “Proposal” is treated as pipeline and excluded from committed portfolio totals.
        </p>
      </form>
    </Modal>
  );
}
