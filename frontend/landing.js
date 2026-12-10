/* ==========================================================================
   LLM Cost Optimizer — Public Landing Page Interactions & Charts
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }

  // 1. Sticky Navbar scroll state
  const navbar = document.getElementById('navbar');
  const onScroll = () => {
    navbar.classList.toggle('scrolled', window.scrollY > 12);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // 2. Mobile Navigation Drawer
  const mobileToggle = document.getElementById('mobileNavToggle');
  const mobileDrawer = document.getElementById('mobileDrawer');
  mobileToggle.addEventListener('click', () => {
    const isOpen = mobileDrawer.classList.toggle('open');
    mobileToggle.setAttribute('aria-expanded', String(isOpen));
    mobileDrawer.setAttribute('aria-hidden', String(!isOpen));
  });

  mobileDrawer.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => {
      mobileDrawer.classList.remove('open');
      mobileToggle.setAttribute('aria-expanded', 'false');
      mobileDrawer.setAttribute('aria-hidden', 'true');
    });
  });

  // 3. Reflect existing session API key cleanly without fake login
  const hasSavedKey = Boolean(localStorage.getItem('llmopt_apiKey'));
  if (hasSavedKey) {
    const signInBtn = document.getElementById('navSignInBtn');
    const mobileSignIn = document.getElementById('mobileSignInBtn');
    if (signInBtn) {
      signInBtn.textContent = 'Open Dashboard';
      signInBtn.href = '/dashboard/index.html';
    }
    if (mobileSignIn) {
      mobileSignIn.textContent = 'Open Dashboard';
      mobileSignIn.href = '/dashboard/index.html';
    }
  }

  // 4. Scroll Reveal via IntersectionObserver
  const reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08 },
    );
    reveals.forEach((el) => observer.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add('visible'));
  }

  // 5. FAQ Accordion
  document.querySelectorAll('.faq-trigger').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = btn.closest('.faq-item');
      const willOpen = !item.classList.contains('open');
      document.querySelectorAll('.faq-item.open').forEach((openItem) => {
        openItem.classList.remove('open');
        openItem.querySelector('.faq-trigger')?.setAttribute('aria-expanded', 'false');
      });
      if (willOpen) {
        item.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  });

  // 6. Copy Code Button
  const copyBtn = document.getElementById('copyCodeBtn');
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const snippet = `const response = await fetch("http://localhost:3001/api/v1/generate", {\n  method: "POST",\n  headers: {\n    "Content-Type": "application/json",\n    "x-api-key": process.env.OPTIMIZER_API_KEY\n  },\n  body: JSON.stringify({\n    prompt: "Explain binary search in 3 concise bullets",\n    priority: "medium",\n    routingStrategy: "balanced",\n    debug: true\n  })\n});`;
      try {
        await navigator.clipboard.writeText(snippet);
        copyBtn.innerHTML = '<span>Copied</span>';
        setTimeout(() => {
          copyBtn.innerHTML = '<i data-lucide="copy"></i><span>Copy Code</span>';
          if (window.lucide) window.lucide.createIcons();
        }, 1800);
      } catch {
        // clipboard blocked in non-HTTPS context
      }
    });
  }

  // 7. Live Provider Status from /health (read-only, never fabricates status)
  fetch('/health')
    .then((r) => (r.ok ? r.json() : null))
    .then((health) => {
      const activeList = health?.services?.providers;
      if (!Array.isArray(activeList)) return;
      document.querySelectorAll('[data-prov-status]').forEach((badge) => {
        const name = badge.getAttribute('data-prov-status');
        if (activeList.includes(name)) {
          badge.textContent = 'Configured';
          badge.style.background = '#FFFFFF';
          badge.style.color = '#090909';
          badge.style.borderColor = '#FFFFFF';
        } else {
          badge.textContent = 'Key Not Set';
        }
      });
    })
    .catch(() => {});

  // 8. Monochromatic Chart.js Sample Previews (visibly labeled as demo/sample data)
  if (window.Chart) {
    const commonScales = {
      x: {
        grid: { color: 'rgba(38, 38, 38, 0.5)' },
        ticks: { color: '#71717A', font: { family: 'IBM Plex Mono, monospace', size: 10 } },
      },
      y: {
        beginAtZero: true,
        grid: { color: 'rgba(38, 38, 38, 0.5)' },
        ticks: { color: '#71717A', font: { family: 'IBM Plex Mono, monospace', size: 10 } },
      },
    };

    const commonPlugins = {
      legend: {
        labels: { color: '#A1A1AA', font: { family: 'Inter, sans-serif', size: 11 }, boxWidth: 10 },
      },
      tooltip: {
        backgroundColor: '#181818',
        borderColor: '#303030',
        borderWidth: 1,
        titleColor: '#FFFFFF',
        bodyColor: '#A1A1AA',
      },
    };

    const days = ['D-12', 'D-10', 'D-8', 'D-6', 'D-4', 'D-2', 'Today'];
    const actualSample = [1.85, 2.1, 1.95, 2.4, 2.15, 2.25, 2.12];
    const baselineSample = [8.4, 9.6, 8.9, 10.8, 9.7, 10.4, 10.6];

    const heroCanvas = document.getElementById('heroPreviewChart');
    if (heroCanvas) {
      new Chart(heroCanvas, {
        type: 'line',
        data: {
          labels: days,
          datasets: [
            {
              label: 'Actual Spend ($)',
              data: actualSample,
              borderColor: '#FFFFFF',
              backgroundColor: 'rgba(255,255,255,0.08)',
              borderWidth: 2,
              tension: 0.28,
              fill: true,
            },
            {
              label: 'Naive Baseline ($)',
              data: baselineSample,
              borderColor: '#71717A',
              borderDash: [5, 5],
              borderWidth: 1.5,
              tension: 0.28,
              fill: false,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: commonPlugins,
          scales: commonScales,
        },
      });
    }

    const spendCanvas = document.getElementById('analyticsPreviewSpendChart');
    if (spendCanvas) {
      new Chart(spendCanvas, {
        type: 'line',
        data: {
          labels: days,
          datasets: [
            {
              label: 'Actual Cost ($)',
              data: actualSample,
              borderColor: '#FFFFFF',
              borderWidth: 2,
              tension: 0.25,
            },
            {
              label: 'Savings ($)',
              data: baselineSample.map((b, i) => Number((b - actualSample[i]).toFixed(2))),
              borderColor: '#A1A1AA',
              borderDash: [4, 4],
              borderWidth: 1.5,
              tension: 0.25,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: commonPlugins,
          scales: commonScales,
        },
      });
    }

    const modelCanvas = document.getElementById('analyticsPreviewModelChart');
    if (modelCanvas) {
      new Chart(modelCanvas, {
        type: 'bar',
        data: {
          labels: ['gemma-3-12b:free', 'llama-3.1-8b', 'gpt-4o-mini', 'llama-3.3-70b', 'gpt-4o'],
          datasets: [
            {
              label: 'Requests (Sample)',
              data: [6200, 4900, 3800, 2320, 1200],
              backgroundColor: ['#FFFFFF', '#D4D4D8', '#A1A1AA', '#71717A', '#52525B'],
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: commonPlugins,
          scales: commonScales,
        },
      });
    }
  }
});
