// Landing page behaviour: copy buttons, FAQ animation + FAQPage data, OS note.

// Copy the command next to each copy button.
for (const btn of document.querySelectorAll('.copy')) {
  btn.addEventListener('click', async () => {
    const text = btn.parentElement.querySelector('code').textContent;
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = '복사됨';
    } catch {
      btn.textContent = '직접 복사해 주세요';
    }
    setTimeout(() => (btn.textContent = '복사'), 1500);
  });
}

// FAQ: <details> works without JS (keyboard too); this only animates the height
// with the same ease-out 300ms as the Figma prototype.
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
for (const d of document.querySelectorAll('.faq details')) {
  const summary = d.querySelector('summary');
  const answer = d.querySelector('.answer');
  summary.addEventListener('click', (e) => {
    if (reduce) return;
    e.preventDefault();
    if (d.open) {
      answer.style.height = answer.scrollHeight + 'px';
      requestAnimationFrame(() => (answer.style.height = '0px'));
      answer.addEventListener('transitionend', () => ((d.open = false), (answer.style.height = '')), { once: true });
    } else {
      d.open = true;
      answer.style.height = '0px';
      requestAnimationFrame(() => (answer.style.height = answer.scrollHeight + 'px'));
      answer.addEventListener('transitionend', () => (answer.style.height = ''), { once: true });
    }
  });
}

// FAQPage structured data, built from the visible questions so they never drift apart.
const faqLd = document.getElementById('faq-ld');
if (faqLd) {
  faqLd.textContent = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [...document.querySelectorAll('.faq details')].map((d) => ({
      '@type': 'Question',
      name: d.querySelector('summary').textContent.trim(),
      acceptedAnswer: { '@type': 'Answer', text: d.querySelector('.answer').textContent.trim() },
    })),
  });
}

// Installers exist for Mac, iPhone (TestFlight) and Android: say so on other systems instead of hiding it.
const note = document.getElementById('os-note');
const ua = navigator.userAgent;
if (note) {
  if (/Android/i.test(ua)) {
    note.textContent = 'Android 앱은 Mac 없이도 써요. 아래 설치 안내에서 Android용 파일을 받으세요.';
    note.hidden = false;
  } else if (/iPhone|iPad/i.test(ua)) {
    note.textContent = 'iPhone 앱은 TestFlight로 설치해요. 아래 설치 안내의 iPhone용 버튼을 누르세요.';
    note.hidden = false;
  } else if (/Windows|Linux/i.test(ua) && !/Mac/i.test(ua)) {
    note.textContent = '설치 파일은 Mac, iPhone, Android용이 있어요. Windows·Linux에서는 Node.js 20으로 코드를 받아 실행할 수 있어요.';
    note.hidden = false;
  }
}

// Mac downloads come per chip. Put the one that fits this Mac first (blue).
// Chrome/Edge report the CPU architecture; Safari doesn't, so fall back to the
// WebGL renderer name ("Apple M…"/"Apple GPU" vs "Intel…"). Unknown → Apple Silicon first.
const macDownloads = document.getElementById('mac-downloads');
async function detectMacArch() {
  try {
    if (navigator.userAgentData?.getHighEntropyValues) {
      const { architecture } = await navigator.userAgentData.getHighEntropyValues(['architecture']);
      if (architecture === 'arm') return 'arm64';
      if (architecture === 'x86') return 'x64';
    }
  } catch {}
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
    if (/Apple (M\d|GPU)/i.test(renderer)) return 'arm64';
    if (/Intel|AMD|Radeon/i.test(renderer)) return 'x64';
  } catch {}
  return null;
}
if (macDownloads && /Mac/i.test(navigator.userAgent) && !/iPhone|iPad/i.test(navigator.userAgent)) {
  detectMacArch().then((arch) => {
    if (arch !== 'x64') return;
    const intel = macDownloads.querySelector('[data-arch="x64"]');
    const silicon = macDownloads.querySelector('[data-arch="arm64"]');
    macDownloads.prepend(intel);
    intel.classList.replace('btn-secondary', 'btn-primary');
    silicon.classList.replace('btn-primary', 'btn-secondary');
  });
}
