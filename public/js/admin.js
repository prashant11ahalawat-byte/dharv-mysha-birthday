/**
 * Admin Portal Box Office Logic
 * PIN Authentication, Real-time Metrics, Guest List with Search, CSV Export & XSS Safety
 */

document.addEventListener('DOMContentLoaded', () => {
  const loginGate = document.getElementById('pin-login-gate');
  const dashboard = document.getElementById('admin-dashboard');
  const pinForm = document.getElementById('pin-form');
  const pinInput = document.getElementById('admin-pin-input');
  const pinError = document.getElementById('pin-error');
  const btnPinSubmit = document.getElementById('btn-pin-submit');

  const btnRefresh = document.getElementById('btn-refresh-data');
  const btnExport = document.getElementById('btn-export-csv');
  const btnLogout = document.getElementById('btn-logout');
  const searchInput = document.getElementById('search-guests-input');
  const tableBody = document.getElementById('guest-table-body');
  const searchStatusInfo = document.getElementById('search-status-info');

  let currentRSVPs = [];
  let authToken = sessionStorage.getItem('admin_token') || '';
  let autoRefreshInterval = null;

  // 1. Check Initial Authentication Status
  checkAuthStatus();

  async function checkAuthStatus() {
    try {
      const res = await fetch('/api/admin/status', {
        headers: getAuthHeaders()
      });
      const data = await res.json();
      if (data.authenticated) {
        showDashboard();
      } else {
        showLoginGate();
      }
    } catch (err) {
      showLoginGate();
    }
  }

  function getAuthHeaders() {
    const headers = { 'Content-Type': 'application/json' };
    if (authToken) {
      headers['X-Admin-Token'] = authToken;
    }
    return headers;
  }

  function showLoginGate() {
    if (autoRefreshInterval) {
      clearInterval(autoRefreshInterval);
      autoRefreshInterval = null;
    }
    dashboard.style.display = 'none';
    loginGate.style.display = 'flex';
    if (pinInput) {
      pinInput.value = '';
      pinInput.focus();
    }
  }

  function showDashboard() {
    loginGate.style.display = 'none';
    dashboard.style.display = 'block';
    loadDashboardData();
    // Auto-refresh metrics and guest list every 5 seconds
    if (!autoRefreshInterval) {
      autoRefreshInterval = setInterval(loadDashboardData, 5000);
    }
  }

  // 2. PIN Login Handler
  pinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = pinInput.value.trim();
    if (!pin) return;

    btnPinSubmit.disabled = true;
    btnPinSubmit.textContent = 'Verifying...';
    hidePinError();

    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin })
      });

      const data = await res.json();

      if (!res.ok || data.error) {
        throw new Error(data.error || 'Invalid PIN');
      }

      authToken = data.token || '';
      sessionStorage.setItem('admin_token', authToken);
      showDashboard();
    } catch (err) {
      showPinError(err.message || 'Incorrect PIN. Please try again.');
      pinInput.select();
    } finally {
      btnPinSubmit.disabled = false;
      btnPinSubmit.textContent = 'Unlock Box Office';
    }
  });

  function showPinError(msg) {
    if (pinError) {
      pinError.textContent = msg;
      pinError.style.display = 'block';
    }
  }

  function hidePinError() {
    if (pinError) {
      pinError.style.display = 'none';
      pinError.textContent = '';
    }
  }

  // 3. Load Dashboard Data & Metrics
  async function loadDashboardData() {
    try {
      if (btnRefresh) btnRefresh.classList.add('loading');

      const res = await fetch('/api/admin/data', {
        headers: getAuthHeaders()
      });

      if (res.status === 401) {
        // Session expired
        sessionStorage.removeItem('admin_token');
        showLoginGate();
        return;
      }

      if (!res.ok) throw new Error('Failed to fetch data');

      const { summary, rsvps } = await res.json();
      currentRSVPs = rsvps || [];

      renderMetrics(summary);
      
      const query = searchInput ? searchInput.value.toLowerCase().trim() : '';
      if (query) {
        const filtered = currentRSVPs.filter(r => {
          const name = (r.name || '').toLowerCase();
          const phone = (r.phone || '').toLowerCase();
          const message = (r.message || '').toLowerCase();
          return name.includes(query) || phone.includes(query) || message.includes(query);
        });
        renderTable(filtered);
      } else {
        renderTable(currentRSVPs);
      }

    } catch (err) {
      console.error('Error loading admin data:', err);
    } finally {
      if (btnRefresh) btnRefresh.classList.remove('loading');
    }
  }

  // Render Metric Stat Cards
  function renderMetrics(summary) {
    if (!summary) return;
    document.getElementById('stat-families-going').textContent = summary.families_attending ?? 0;
    document.getElementById('stat-total-guests').textContent = summary.total_guests ?? 0;
    document.getElementById('stat-adults').textContent = summary.total_adults ?? 0;
    document.getElementById('stat-kids').textContent = summary.total_kids ?? 0;
    document.getElementById('stat-cant-make-it').textContent = summary.cant_make_it ?? 0;
    document.getElementById('stat-total-responses').textContent = summary.total_responses ?? 0;
  }

  // Strict HTML Escaping to prevent XSS
  function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Format ISO Date nicely
  function formatDate(isoStr) {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      return d.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return isoStr;
    }
  }

  // Render Table Rows with Escaping
  function renderTable(rsvps) {
    tableBody.innerHTML = '';

    if (!rsvps || rsvps.length === 0) {
      tableBody.innerHTML = `
        <tr>
          <td colspan="9" class="empty-table-state">
            <div class="empty-icon">🎟️</div>
            <p>No RSVPs found yet. Responses submitted on the invite page will appear here.</p>
          </td>
        </tr>
      `;
      if (searchStatusInfo) {
        searchStatusInfo.textContent = '0 records';
      }
      return;
    }

    if (searchStatusInfo) {
      searchStatusInfo.textContent = `Showing ${rsvps.length} of ${currentRSVPs.length} responses`;
    }

    rsvps.forEach((r) => {
      const isAttending = r.attending === 1 || r.attending === true;
      const tr = document.createElement('tr');

      tr.innerHTML = `
        <td class="guest-name-cell">
          ${escapeHTML(r.name)}
        </td>
        <td>
          <span class="status-badge ${isAttending ? 'attending' : 'declined'}">
            ${isAttending ? '🍿 Attending' : '💌 Declined'}
          </span>
        </td>
        <td class="count-cell">${isAttending ? escapeHTML(r.adults) : '-'}</td>
        <td class="count-cell">${isAttending ? escapeHTML(r.kids) : '-'}</td>
        <td class="count-cell" style="font-size: 1.05rem; color: #fff;">
          ${isAttending ? escapeHTML(r.total_guests) : '-'}
        </td>
        <td>
          ${r.phone ? `<a href="tel:${escapeHTML(r.phone)}" style="color: #60a5fa; text-decoration: none;">${escapeHTML(r.phone)}</a>` : '<span style="color: #64748b;">—</span>'}
        </td>
        <td class="message-cell">
          ${r.message ? `"${escapeHTML(r.message)}"` : '<span style="color: #64748b;">—</span>'}
        </td>
        <td class="time-cell">
          ${formatDate(r.created_at)}
        </td>
        <td style="text-align: right;">
          <button type="button" class="btn-delete-row" data-id="${r.id}" title="Delete this entry" aria-label="Delete RSVP from ${escapeHTML(r.name)}">
            🗑️
          </button>
        </td>
      `;

      tableBody.appendChild(tr);
    });

    // Attach Delete Handlers
    tableBody.querySelectorAll('.btn-delete-row').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (!confirm('Are you sure you want to remove this RSVP entry?')) return;

        try {
          const res = await fetch(`/api/admin/rsvp/${id}`, {
            method: 'DELETE',
            headers: getAuthHeaders()
          });
          if (res.ok) {
            loadDashboardData();
          } else {
            alert('Unable to delete entry.');
          }
        } catch (err) {
          alert('Network error while deleting entry.');
        }
      });
    });
  }

  // 4. Real-time Search / Filter
  searchInput.addEventListener('input', (e) => {
    const query = e.target.value.toLowerCase().trim();
    if (!query) {
      renderTable(currentRSVPs);
      return;
    }

    const filtered = currentRSVPs.filter(r => {
      const name = (r.name || '').toLowerCase();
      const phone = (r.phone || '').toLowerCase();
      const message = (r.message || '').toLowerCase();
      return name.includes(query) || phone.includes(query) || message.includes(query);
    });

    renderTable(filtered);
  });

  // 5. Refresh Button
  btnRefresh.addEventListener('click', () => {
    loadDashboardData();
  });

  // 6. CSV Export Button
  btnExport.addEventListener('click', async () => {
    try {
      const res = await fetch('/api/admin/export-csv', {
        headers: getAuthHeaders()
      });

      if (res.status === 401) {
        showLoginGate();
        return;
      }

      if (!res.ok) throw new Error('Failed to generate CSV export');

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const dateStr = new Date().toISOString().slice(0, 10);
      a.download = `dharv-mysha-birthday-rsvps-${dateStr}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      alert('Error downloading CSV: ' + err.message);
    }
  });

  // 7. Logout Button
  btnLogout.addEventListener('click', async () => {
    try {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: getAuthHeaders()
      });
    } catch (e) {
      // ignore
    }
    authToken = '';
    sessionStorage.removeItem('admin_token');
    showLoginGate();
  });

  // 8. Manual Add Guest Modal & Form
  const btnOpenAddModal = document.getElementById('btn-open-add-modal');
  const addModal = document.getElementById('add-guest-modal');
  const btnCloseModal = document.getElementById('btn-close-modal');
  const btnCancelModal = document.getElementById('btn-cancel-modal');
  const manualForm = document.getElementById('manual-add-form');
  const manualAttending = document.getElementById('manual-attending');
  const manualCountsWrap = document.getElementById('manual-counts-wrap');
  const manualError = document.getElementById('manual-add-error');
  const btnSubmitManual = document.getElementById('btn-submit-manual');

  if (btnOpenAddModal && addModal) {
    btnOpenAddModal.addEventListener('click', () => {
      addModal.style.display = 'flex';
      if (manualForm) manualForm.reset();
      if (manualCountsWrap) manualCountsWrap.style.display = 'grid';
      if (manualError) manualError.style.display = 'none';
      const nameInput = document.getElementById('manual-name');
      if (nameInput) nameInput.focus();
    });

    const closeModal = () => {
      addModal.style.display = 'none';
    };

    if (btnCloseModal) btnCloseModal.addEventListener('click', closeModal);
    if (btnCancelModal) btnCancelModal.addEventListener('click', closeModal);

    addModal.addEventListener('click', (e) => {
      if (e.target === addModal) closeModal();
    });

    if (manualAttending && manualCountsWrap) {
      manualAttending.addEventListener('change', () => {
        manualCountsWrap.style.display = manualAttending.value === 'yes' ? 'grid' : 'none';
      });
    }

    if (manualForm) {
      manualForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = (document.getElementById('manual-name')?.value || '').trim();
        const isAttending = manualAttending?.value === 'yes';
        const adults = isAttending ? (parseInt(document.getElementById('manual-adults')?.value, 10) || 0) : 0;
        const kids = isAttending ? (parseInt(document.getElementById('manual-kids')?.value, 10) || 0) : 0;
        const phone = (document.getElementById('manual-phone')?.value || '').trim();
        const message = (document.getElementById('manual-message')?.value || '').trim();

        if (!name) {
          if (manualError) {
            manualError.textContent = 'Please enter guest / family name.';
            manualError.style.display = 'block';
          }
          return;
        }

        if (isAttending && adults + kids < 1) {
          if (manualError) {
            manualError.textContent = 'Please enter at least 1 guest (adult or kid).';
            manualError.style.display = 'block';
          }
          return;
        }

        if (btnSubmitManual) {
          btnSubmitManual.disabled = true;
          btnSubmitManual.textContent = 'Saving...';
        }
        if (manualError) manualError.style.display = 'none';

        try {
          const res = await fetch('/api/rsvp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, attending: isAttending, adults, kids, phone, message })
          });
          const data = await res.json();
          if (!res.ok || data.error) {
            throw new Error(data.error || 'Failed to save guest.');
          }
          closeModal();
          loadDashboardData();
        } catch (err) {
          if (manualError) {
            manualError.textContent = err.message;
            manualError.style.display = 'block';
          }
        } finally {
          if (btnSubmitManual) {
            btnSubmitManual.disabled = false;
            btnSubmitManual.textContent = 'Save Guest';
          }
        }
      });
    }
  }
});
