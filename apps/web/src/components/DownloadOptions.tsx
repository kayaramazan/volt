'use client';

import { useEffect, useState } from 'react';
import { release } from '@/content/site';
import { detectOs, osLabel, type Os } from '@/lib/os';

type Target = { label: string; url: string | null };

const platforms: ReadonlyArray<{ os: Os; body: string; targets: ReadonlyArray<Target> }> = [
  {
    os: 'mac',
    body: 'Universal build for Apple Silicon and Intel. Includes the Quick Run desktop widget.',
    targets: [{ label: 'Download .dmg', url: release.urls.macDmg }],
  },
  {
    os: 'windows',
    body: '64-bit installer for Windows 10 and later.',
    targets: [{ label: 'Download .exe', url: release.urls.winExe }],
  },
  {
    os: 'linux',
    body: 'AppImage for any distribution, or a .deb package for Debian and Ubuntu.',
    targets: [
      { label: 'AppImage', url: release.urls.linuxAppImage },
      { label: '.deb', url: release.urls.linuxDeb },
    ],
  },
];

function TargetLink({ target, primary }: { target: Target; primary: boolean }) {
  const look = primary ? 'btn-primary' : 'btn border border-border bg-bg font-medium hover:border-neutral-600';
  if (!target.url) {
    // No release published yet: keep the layout, but don't offer a dead link.
    return (
      <span className="btn flex-1 cursor-not-allowed whitespace-nowrap border border-border bg-bg px-3 text-[15px] font-medium text-text-muted">
        {target.label} · soon
      </span>
    );
  }
  return (
    <a href={target.url} className={`${look} flex-1 px-3`}>
      {target.label}
    </a>
  );
}

export function DownloadOptions() {
  // Before the OS is known (and on phones) macOS leads, as in the design.
  const [os, setOs] = useState<Os>('mac');
  useEffect(() => {
    setOs(detectOs(navigator.userAgent) ?? 'mac');
  }, []);
  const primary = platforms.find((p) => p.os === os)?.targets[0];

  return (
    <>
      <div className="flex flex-col items-center gap-5">
        {primary?.url ? (
          <a href={primary.url} className="btn-primary mt-3 px-8 py-4 text-[17px]">
            Download for {osLabel[os]}
          </a>
        ) : (
          <span className="btn mt-3 cursor-not-allowed border border-border bg-bg-elevated px-8 py-4 text-[17px] font-semibold text-text-muted">
            Download for {osLabel[os]} · coming soon
          </span>
        )}
        <p className="font-mono text-[13px] text-text-muted">
          v{release.version}
          {release.sizeMb ? ` · ${release.sizeMb} MB` : null}
        </p>
      </div>
      <ul className="mt-16 grid w-full grid-cols-1 gap-4 text-left md:grid-cols-3">
        {platforms.map((p) => {
          const current = p.os === os;
          return (
            <li
              key={p.os}
              className={`flex flex-col gap-3.5 rounded-[14px] border p-7 ${
                current ? 'border-accent bg-accent-bg' : 'border-border bg-bg-elevated'
              }`}
            >
              <h2 className="text-xl font-semibold">{osLabel[p.os]}</h2>
              <p className={`flex-grow text-[15px] ${current ? 'text-text-soft' : 'text-text-muted'}`}>{p.body}</p>
              <div className="flex gap-2.5">
                {p.targets.map((t) => (
                  <TargetLink key={t.label} target={t} primary={current} />
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
