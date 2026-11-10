import { AUTHOR, EXTERNAL } from '../author.ts';
import { Card, KV, PageHeader } from '../components/ui.tsx';

export function About() {
  return (
    <div>
      <PageHeader title="About" subtitle="Who builds TrustBench, and how to support it." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={AUTHOR.name}>
          {AUTHOR.bio && <p className="mb-3 text-sm text-slate-700">{AUTHOR.bio}</p>}
          <KV
            rows={[
              [
                'Website',
                <a className="text-indigo-600 underline" href={AUTHOR.website} {...EXTERNAL}>
                  {AUTHOR.websiteLabel}
                </a>,
              ],
              [
                'GitHub',
                <a className="text-indigo-600 underline" href={AUTHOR.github} {...EXTERNAL}>
                  {AUTHOR.github.replace('https://', '')}
                </a>,
              ],
              [
                'Email',
                <a className="text-indigo-600 underline" href={`mailto:${AUTHOR.email}`}>
                  {AUTHOR.email}
                </a>,
              ],
            ]}
          />
        </Card>
        <Card title="Support this project">
          <p className="text-sm text-slate-700">If TrustBench helps you learn, test or troubleshoot single sign-on, you can support its development on GitHub Sponsors.</p>
          <a className="btn-primary mt-3" href={AUTHOR.sponsor} {...EXTERNAL}>
            <span aria-hidden>♥</span> Sponsor
          </a>
        </Card>
      </div>
    </div>
  );
}
