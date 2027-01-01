const Admin = {
  filterList(containerId, query) {
    var container = document.getElementById(containerId);
    if (!container) return;
    var q = (query || '').toLowerCase().trim();
    var items = container.querySelectorAll('.item-card, .slide-item, .notice-item, .event-item, .testimonial-row, .admission-item, .program-card, .gallery-item, .marquee-item, .work-item');
    items.forEach(function (el) {
      var text = (el.textContent || '').toLowerCase();
      el.style.display = !q || text.indexOf(q) !== -1 ? '' : 'none';
    });
  },
  scrollToForm(sectionId) {
    var section = document.getElementById(sectionId);
    if (!section) return;
    var form = section.classList.contains('add-form') ? section : section.querySelector('.add-form');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  isLoggedIn: false,
  _settings: null,
  _editingSlideId: null,
  _editingNoticeId: null,
  _editingTeacherId: null,
  _editingStaffId: null,
  _editingEventId: null,
  _editingTestimonialId: null,
  _editingMarqueeIndex: null,
  _editingWorkId: null,
  _editingGalleryId: null,
  _editingProgramId: null,
  _programSubjectsDraft: [],

  async init() {
    if (typeof PasswordReset !== 'undefined') PasswordReset.init({ mode: 'admin' });
    await this.checkLogin();
    this.setupNavigation();
  },

  async checkLogin() {
    const auth = sessionStorage.getItem('sss_admin_auth');
    if (auth === 'true') {
      this.isLoggedIn = true;
      document.getElementById('loginOverlay').classList.add('hidden');
      document.getElementById('adminDashboard').classList.remove('hidden');
      try { if (typeof seedData === 'function') await seedData(); } catch(e) { console.warn('seedData error:', e); }
      await this.loadAllData();
      try {
        var last = localStorage.getItem('sss_admin_last_section');
        if (last && document.getElementById(last)) switchTab(last);
      } catch (e) {}
    }
  },

  async login(username, password) {
    var signIn = async function () {
      this.isLoggedIn = true;
      sessionStorage.setItem('sss_admin_auth', 'true');
      document.getElementById('loginOverlay').classList.add('hidden');
      document.getElementById('adminDashboard').classList.remove('hidden');
      try { if (typeof seedData === 'function') await seedData(); } catch(e) { console.warn('seedData error:', e); }
      await this.loadAllData();
      try {
        var last = localStorage.getItem('sss_admin_last_section');
        if (last && document.getElementById(last)) switchTab(last);
      } catch (e) {}
      return true;
    }.bind(this);
    try {
      // Live settings first: a password changed via email OTP (or another browser)
      // must work immediately even when this browser has cached site_settings.
      var live = await supabase.select('site_settings', { limit: 1, select: 'adminUsername,adminPassword' });
      if (live && !live.error && live.data && live.data.length) {
        var fresh = live.data[0] || {};
        if (username === (fresh.adminUsername || 'amitrazbanc') && password === (fresh.adminPassword || 'school1122@')) {
          return await signIn();
        }
      } else {
        var settings = await DataStore.get('SETTINGS') || {};
        if (username === (settings.adminUsername || 'amitrazbanc') && password === (settings.adminPassword || 'school1122@')) {
          return await signIn();
        }
      }
    } catch (e) {
      console.error('Login error:', e);
      showToast('Login failed. Check your connection.', 'error');
    }
    return false;
  },

  logout() {
    this.isLoggedIn = false;
    sessionStorage.removeItem('sss_admin_auth');
    var lo = document.getElementById('loginOverlay');
    var ad = document.getElementById('adminDashboard');
    if(lo) lo.classList.remove('hidden');
    if(ad) ad.classList.add('hidden');
  },

  setupNavigation() {
    var self = this;
    document.querySelectorAll('.nav-item[data-section]').forEach(function (item) {
      item.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        switchTab(item.dataset.section);
      });
    });
    var loginForm = document.getElementById('loginForm');
    if (loginForm) {
      loginForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var username = document.getElementById('username').value;
        var password = document.getElementById('password').value;
        var ok = await Admin.login(username, password);
        if (!ok) document.getElementById('loginError').textContent = 'Invalid username or password';
      });
    }
    var overlay = document.getElementById('sidebarOverlay');
    if (overlay) overlay.addEventListener('click', function () { self.closeSidebar(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        closeModal();
        self.closeSidebar();
      }
    });
    var modal = document.getElementById('editModal');
    if (modal) modal.addEventListener('click', function (e) {
      if (e.target === modal) closeModal();
    });
  },

  closeSidebar() {
    var sidebar = document.getElementById('sidebar');
    var overlay = document.getElementById('sidebarOverlay');
    var btn = document.getElementById('sidebarToggle');
    if (sidebar) sidebar.classList.remove('show');
    if (overlay) overlay.classList.remove('show');
    document.body.classList.remove('sidebar-open');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  },

  async loadAllData() {
    this._settings = await DataStore.get('SETTINGS') || {};
    await Promise.all([
      this.loadSlides(),
      this.loadAbout(),
      this.loadStats(),
      this.loadNotices(),
      this.loadPrograms(),
      this.loadTeachers(),
      this.loadStaff(),
      this.loadGallery(),
      this.loadWorks(),
      this.loadEvents(),
      this.loadTestimonials(),
      this.loadMarquee(),
      this.loadSectionTexts(),
      this.loadHomepageVisibility()
    ]);
    await this.loadDashboard();
  },

  async loadHomepageVisibility() {
    var v = await DataStore.get('HOMEPAGE_VISIBILITY') || {};
    var map = { hero: 'hpHeroToggle', about: 'hpAboutToggle', stats: 'hpStatsToggle', notices: 'hpNoticesToggle', programs: 'hpProgramsToggle', teachers: 'hpTeachersToggle', staff: 'hpStaffToggle', gallery: 'hpGalleryToggle', events: 'hpEventsToggle', testimonials: 'hpTestimonialsToggle', admission: 'hpAdmissionToggle', contact: 'hpContactToggle' };
    Object.keys(map).forEach(function (key) {
      var el = document.getElementById(map[key]);
      if (el) el.checked = v[key] !== false;
    });
  },

  async loadDashboard() {
    try {
      var stats = await DataStore.getDashboardStats();
      var testimonials = await DataStore.get('TESTIMONIALS');
      var tLocal = [];
      try { tLocal = JSON.parse(localStorage.getItem('sss_testimonials') || '[]'); } catch (e) {}
      var tCount = Array.isArray(testimonials) && testimonials.length ? testimonials.length
        : (Array.isArray(tLocal) && tLocal.length ? tLocal.length : (stats.testimonials || 0));
      document.getElementById('dashSlides').textContent = stats.slides || 0;
      document.getElementById('dashNotices').textContent = stats.notices || 0;
      document.getElementById('dashPrograms').textContent = stats.programs || 0;
      document.getElementById('dashTeachers').textContent = stats.teachers || 0;
      document.getElementById('dashStaff').textContent = stats.staff || 0;
      document.getElementById('dashGallery').textContent = stats.gallery || 0;
      document.getElementById('dashEvents').textContent = stats.events || 0;
      document.getElementById('dashTestimonials').textContent = tCount;
    } catch(e) {
      console.warn('Dashboard load error:', e);
      try {
        var t = await DataStore.get('TESTIMONIALS');
        var el = document.getElementById('dashTestimonials');
        var local = []; try { local = JSON.parse(localStorage.getItem('sss_testimonials') || '[]'); } catch (e3) {}
        if (el) el.textContent = (Array.isArray(t) && t.length ? t.length : (Array.isArray(local) ? local.length : 0));
      } catch (e2) {}
    }
    try {
      var works = await DataStore.get('STUDENT_WORKS');
      var dw = document.getElementById('dashStudentWorks');
      if (dw) dw.textContent = Array.isArray(works) ? works.length : 0;
    } catch (e) {}
    var admissions = await this._getAdmissions();
    document.getElementById('dashAdmissions').textContent = admissions.length;
    var settings = this._settings || await DataStore.get('SETTINGS') || {};
    document.getElementById('dashAdmissionForm').textContent = settings.admissionEnabled !== false ? 'Enabled' : 'Disabled';
  },

  toggleHomeSection(section, visible) {
    DataStore.get('HOMEPAGE_VISIBILITY').then(function (v) {
      v = v || {};
      v[section] = visible;
      DataStore.set('HOMEPAGE_VISIBILITY', v).then(function () {
        showToast((visible ? 'Shown' : 'Hidden') + ' ' + section + ' section');
      });
    });
  },

  getSectionTexts() {
    return (async function () {
      var texts = {};
      try {
        var res = await supabase.select('site_settings', { select: 'section_texts', limit: 1 });
        if (res && !res.error && res.data && res.data.length && res.data[0].section_texts) {
          texts = typeof res.data[0].section_texts === 'string'
            ? JSON.parse(res.data[0].section_texts)
            : res.data[0].section_texts;
        }
      } catch (e) {}
      if (!Object.keys(texts || {}).length) {
        try { texts = JSON.parse(localStorage.getItem('sss_section_texts') || '{}') || {}; } catch (e2) { texts = {}; }
      }
      return texts || {};
    })();
  },

  async loadSectionTexts() {
    var texts = await this.getSectionTexts();
    document.querySelectorAll('[id^="stxt-"]').forEach(function (el) {
      el.value = texts[el.id.slice(5)] || '';
    });
  },

  async saveSectionTexts() {
    var texts = {};
    document.querySelectorAll('[id^="stxt-"]').forEach(function (el) {
      var val = (el.value || '').trim();
      if (val) texts[el.id.slice(5)] = val;
    });
    try { localStorage.setItem('sss_section_texts', JSON.stringify(texts)); } catch (e) {}
    var savedOnline = false;
    try {
      var existing = await DataStore.get('SETTINGS') || {};
      existing.section_texts = texts;
      await DataStore.set('SETTINGS', existing);
      savedOnline = true;
    } catch (e) {
      try {
        var res = await supabase.update('site_settings', 1, { section_texts: texts });
        savedOnline = !!(res && !res.error);
      } catch (e2) {
        console.warn('Could not save section_texts to Supabase (run sql/019_cms_tables.sql):', e2);
      }
    }
    CacheManager.invalidate('SETTINGS');
    showToast(savedOnline ? 'Section texts saved!' : 'Section texts saved in this browser (run sql/019_cms_tables.sql to sync online)');
  },

  async loadSettings() {
    var settings = this._settings || await DataStore.get('SETTINGS') || {};
    setVal('settingSchoolName', settings.schoolName);
    setVal('settingTagline', settings.tagline);
    setVal('settingEstablished', settings.established);
    setVal('settingAddress', settings.address);
    setVal('settingPhone', settings.phone);
    setVal('settingEmail', settings.email);
    setVal('settingFacebook', settings.facebook);
    setVal('settingYoutube', settings.youtube);
    setVal('settingMap', settings.mapUrl);
    setVal('settingAdminUsername', settings.adminUsername || 'amitrazbanc');
    setVal('settingAdminRecoveryEmail', settings.adminRecoveryEmail || settings.email || '');
    try {
      var rec = await supabase.select('site_settings', { limit: 1, select: 'adminRecoveryEmail' });
      if (rec && !rec.error && rec.data && rec.data.length && rec.data[0].adminRecoveryEmail) {
        this._settings = Object.assign({}, this._settings || settings || {}, { adminRecoveryEmail: rec.data[0].adminRecoveryEmail });
        setVal('settingAdminRecoveryEmail', rec.data[0].adminRecoveryEmail);
      }
    } catch (e) {}
    var admEnabled = document.getElementById('settingAdmissionEnabled');
    if (admEnabled) admEnabled.checked = settings.admissionEnabled !== false;
    if (settings.logo) {
      var preview = document.getElementById('logoPreview');
      if (preview) preview.innerHTML = '<img src="' + escapeAdminAttr(settings.logo) + '" alt="Logo">';
    }
  },

  async saveSettings() {
    var fileInput = document.getElementById('settingLogo');
    var password = document.getElementById('settingPassword').value;
    var existing = this._settings || await DataStore.get('SETTINGS') || {};
    var settings = Object.assign({}, existing, {
      schoolName: document.getElementById('settingSchoolName').value,
      tagline: document.getElementById('settingTagline').value,
      established: document.getElementById('settingEstablished').value,
      address: document.getElementById('settingAddress').value,
      phone: document.getElementById('settingPhone').value,
      email: document.getElementById('settingEmail').value,
      facebook: document.getElementById('settingFacebook').value,
      youtube: document.getElementById('settingYoutube').value,
      mapUrl: document.getElementById('settingMap').value,
      adminUsername: (document.getElementById('settingAdminUsername').value || '').trim() || existing.adminUsername || 'amitrazbanc',
      admissionEnabled: document.getElementById('settingAdmissionEnabled').checked
    });
    if (password) settings.adminPassword = password;
    else settings.adminPassword = existing.adminPassword || 'school1122@';
    if (fileInput.files && fileInput.files[0]) {
      settings.logo = await compressImage(fileInput.files[0], 600, 0.8);
    } else {
      settings.logo = existing.logo || '';
    }
    var recoveryEmail = ((document.getElementById('settingAdminRecoveryEmail') || {}).value || '').trim();
    settings.adminRecoveryEmail = recoveryEmail || '';
    this._settings = settings;
    try {
      await DataStore.set('SETTINGS', settings);
      try { await supabase.update('site_settings', 1, { adminRecoveryEmail: recoveryEmail || null }); } catch (e) {}
      showToast('Settings saved!');
    } catch (e) {
      console.error('Save settings error:', e);
      showToast('Settings saved locally (online sync failed)', 'error');
    }
    this.loadSettings();
  },

  _setFormMode(prefix, editing, addLabel, editLabel) {
    var title = document.getElementById(prefix + 'FormTitle');
    var btn = document.getElementById(prefix + 'SaveBtn');
    var cancel = document.getElementById(prefix + 'CancelBtn');
    if (title) title.textContent = editing ? editLabel : addLabel;
    if (btn) btn.innerHTML = editing ? '<i class="fas fa-save"></i> ' + editLabel.replace(/^Edit /,'Save ') : '<i class="fas fa-plus"></i> ' + addLabel;
    if (cancel) cancel.style.display = editing ? 'inline-flex' : 'none';
  },

  async loadSlides() {
    var slides = await DataStore.get('SLIDES') || [];
    slides = (Array.isArray(slides) ? slides : []).slice().sort(function(a,b){ return (a.sort_order||0)-(b.sort_order||0); });
    var container = document.getElementById('slidesList');
    container.innerHTML = slides.map(function (s) {
      return '<div class="slide-item">' +
        '<img src="' + escapeAdminAttr(s.image_url || s.image || '') + '" alt="">' +
        '<div><strong>' + escapeAdminHtml(s.title || '(Untitled)') + '</strong><br><small>' + escapeAdminHtml(s.subtitle || '') + '</small></div>' +
        '<span>Order: ' + escapeAdminHtml(String(s.sort_order || s.order || 0)) + '</span>' +
        '<div class="item-actions"><button class="btn-edit" onclick="Admin.editSlide(\'' + escapeAdminAttr(s.id) + '\')">Edit</button><button class="btn-delete" onclick="Admin.deleteSlide(\'' + escapeAdminAttr(s.id) + '\')">Delete</button></div></div>';
    }).join('') || '<p>No slides added yet.</p>';
    document.getElementById('slidesCount').textContent = slides.length + ' slides';
  },

  cancelSlideEdit() {
    this._editingSlideId = null;
    clearForm(['slideTitle', 'slideSubtitle', 'slideBtnText', 'slideBtnLink', 'slideOrder', 'slideImage']);
    var preview = document.getElementById('slidePreview'); if (preview) preview.innerHTML = '';
    this._setFormMode('slide', false, 'Add New Slide', 'Edit Slide');
    var btn = document.getElementById('slideSaveBtn'); if (btn) btn.innerHTML = '<i class="fas fa-plus"></i> Add Slide';
  },

  async addSlide() {
    var fileInput = document.getElementById('slideImage');
    var existing = null;
    if (this._editingSlideId) {
      var all = await DataStore.get('SLIDES') || [];
      existing = (all || []).find(function(s){ return String(s.id) === String(Admin._editingSlideId); }) || null;
    }
    if (!this._editingSlideId && (!fileInput.files || !fileInput.files[0])) { showToast('Please select an image', 'error'); return; }
    var image = existing ? (existing.image_url || existing.image || '') : '';
    if (fileInput.files && fileInput.files[0]) image = await compressImage(fileInput.files[0], 1600, 0.78);
    if (!image) { showToast('Please select an image', 'error'); return; }
    var slide = {
      title: document.getElementById('slideTitle').value,
      subtitle: document.getElementById('slideSubtitle').value,
      btn_text: document.getElementById('slideBtnText').value,
      btn_link: document.getElementById('slideBtnLink').value,
      image_url: image,
      sort_order: parseInt(document.getElementById('slideOrder').value) || 1
    };
    try {
      if (this._editingSlideId) {
        await DataStore.update('SLIDES', this._editingSlideId, slide);
        showToast('Slide updated!');
      } else {
        await DataStore.push('SLIDES', slide);
        showToast('Slide added!');
      }
      this.cancelSlideEdit();
      await this.loadSlides();
      await this.loadDashboard();
    } catch (e) { console.error(e); showToast('Could not save slide', 'error'); }
  },

  async deleteSlide(id) {
    if (!confirm('Delete this slide?')) return;
    var ok = await DataStore.delete('SLIDES', id);
    showToast(ok === false ? 'Could not delete slide' : 'Slide deleted', ok === false ? 'error' : 'success');
    this.loadSlides(); this.loadDashboard();
  },

  editSlide(id) {
    var self = this;
    DataStore.get('SLIDES').then(function (slides) {
      var slide = (slides || []).find(function (s) { return String(s.id) === String(id); });
      if (!slide) return;
      self._editingSlideId = id;
      setVal('slideTitle', slide.title);
      setVal('slideSubtitle', slide.subtitle);
      setVal('slideBtnText', slide.btn_text || slide.btnText || '');
      setVal('slideBtnLink', slide.btn_link || slide.btnLink || '');
      setVal('slideOrder', slide.sort_order || slide.order || 1);
      var preview = document.getElementById('slidePreview');
      if (preview && (slide.image_url || slide.image)) preview.innerHTML = '<img src="' + escapeAdminAttr(slide.image_url || slide.image) + '" alt="Slide preview">';
      self._setFormMode('slide', true, 'Add New Slide', 'Edit Slide');
      var btn = document.getElementById('slideSaveBtn'); if (btn) btn.innerHTML = '<i class="fas fa-save"></i> Save Slide';
      Admin.scrollToForm('slideForm');
    });
  },

  async loadAbout() {
    var about = await DataStore.get('ABOUT');
    if (Array.isArray(about)) about = about[0] || null;
    about = about || {};
    setVal('aboutHistory', about.history || '');
    setVal('aboutVision', about.vision || '');
    setVal('aboutMission', about.mission || '');
    setVal('aboutValues', about.values || '');
    setVal('principalName', about.principal_name || about.principalName || '');
    setVal('principalMessage', about.principal_message || about.principalMessage || '');
    setVal('generalBlockDesc', about.general_block || about.generalBlock || '');
    setVal('technicalBlockDesc', about.technical_block || about.technicalBlock || '');
    var photo = about.principal_photo || about.principalPhoto;
    if (photo) {
      var preview = document.getElementById('principalPhotoPreview');
      if (preview) preview.innerHTML = '<img src="' + escapeAdminAttr(photo) + '" alt="Head Teacher">';
    }
  },

  async saveAbout() {
    var fileInput = document.getElementById('principalPhoto');
    var existing = await DataStore.get('ABOUT');
    if (Array.isArray(existing)) existing = existing[0] || {};
    existing = existing || {};
    var about = {
      history: document.getElementById('aboutHistory').value,
      vision: document.getElementById('aboutVision').value,
      mission: document.getElementById('aboutMission').value,
      values: document.getElementById('aboutValues').value,
      principal_name: document.getElementById('principalName').value,
      principal_message: document.getElementById('principalMessage').value,
      general_block: document.getElementById('generalBlockDesc').value,
      technical_block: document.getElementById('technicalBlockDesc').value,
      principal_photo: existing.principal_photo || existing.principalPhoto || ''
    };
    if (fileInput.files && fileInput.files[0]) {
      about.principal_photo = await compressImage(fileInput.files[0], 1000, 0.75);
    }
    await DataStore.set('ABOUT', about);
    showToast('About section saved!');
    this.loadAbout();
  },

  async loadStats() {
    var stats = await DataStore.get('STATS');
    if (Array.isArray(stats)) stats = stats[0] || {};
    stats = stats || {};
    setVal('statStudents', stats.students || 0);
    setVal('statTeachers', stats.teachers || 0);
    setVal('statStaff', stats.staff || 0);
    setVal('statGraduates', stats.graduates || 0);
    setVal('statYears', stats.years || 10);
  },

  async saveStats() {
    var stats = {
      students: parseInt(document.getElementById('statStudents').value) || 0,
      teachers: parseInt(document.getElementById('statTeachers').value) || 0,
      staff: parseInt(document.getElementById('statStaff').value) || 0,
      graduates: parseInt(document.getElementById('statGraduates').value) || 0,
      years: parseInt(document.getElementById('statYears').value) || 10
    };
    await DataStore.set('STATS', stats);
    showToast('Statistics saved!');
  },

  async loadNotices() {
    var notices = await DataStore.get('NOTICES') || [];
    var container = document.getElementById('noticesList');
    container.innerHTML = (Array.isArray(notices) ? notices : []).map(function (n) {
      var date = n.date || n.date_bs || '';
      return '<div class="notice-item priority-' + escapeAdminAttr(n.priority || 'normal') + '">' +
        '<div><strong>' + escapeAdminHtml(n.title || '') + '</strong><br><small>' + escapeAdminHtml(date) + ' | ' + escapeAdminHtml(n.priority || 'normal') + '</small>' +
        (n.attachment_url ? '<br><small><a href="' + escapeAdminAttr(n.attachment_url) + '" target="_blank" rel="noopener">Attachment</a></small>' : '') +
        '</div><div class="item-actions"><button class="btn-edit" onclick="Admin.editNotice(\'' + escapeAdminAttr(n.id) + '\')">Edit</button><button class="btn-delete" onclick="Admin.deleteNotice(\'' + escapeAdminAttr(n.id) + '\')">Delete</button></div></div>';
    }).join('') || '<p>No notices added yet.</p>';
    document.getElementById('noticesCount').textContent = (notices || []).length + ' notices';
  },

  cancelNoticeEdit() {
    this._editingNoticeId = null;
    clearForm(['noticeTitle', 'noticeDate', 'noticeContent', 'noticeAttachment']);
    var p = document.getElementById('noticePriority'); if (p) p.value = 'normal';
    this._setFormMode('notice', false, 'Add Notice', 'Edit Notice');
    var btn = document.getElementById('noticeSaveBtn'); if (btn) btn.innerHTML = '<i class="fas fa-plus"></i> Add Notice';
  },

  async addNotice() {
    var title = document.getElementById('noticeTitle').value;
    if (!title) { showToast('Please enter a title', 'error'); return; }
    var notice = {
      title: title,
      date: document.getElementById('noticeDate').value,
      content: document.getElementById('noticeContent').value,
      priority: document.getElementById('noticePriority').value,
      attachment_url: document.getElementById('noticeAttachment').value
    };
    notice.date_bs = notice.date ? (typeof adToBsStr === 'function' ? adToBsStr(notice.date) : '') : '';
    try {
      if (this._editingNoticeId) {
        await DataStore.update('NOTICES', this._editingNoticeId, notice);
        showToast('Notice updated!');
      } else {
        await DataStore.push('NOTICES', notice);
        showToast('Notice added!');
      }
      this.cancelNoticeEdit();
      this.loadNotices(); this.loadDashboard();
    } catch (e) { console.error(e); showToast('Could not save notice', 'error'); }
  },

  async deleteNotice(id) {
    if (!confirm('Delete this notice?')) return;
    var ok = await DataStore.delete('NOTICES', id);
    showToast(ok === false ? 'Could not delete notice' : 'Notice deleted', ok === false ? 'error' : 'success');
    this.loadNotices(); this.loadDashboard();
  },

  editNotice(id) {
    var self = this;
    DataStore.get('NOTICES').then(function (notices) {
      var n = (notices || []).find(function (x) { return String(x.id) === String(id); });
      if (!n) return;
      self._editingNoticeId = id;
      setVal('noticeTitle', n.title);
      setVal('noticeDate', n.date);
      setVal('noticeContent', n.content);
      setVal('noticePriority', n.priority || 'normal');
      setVal('noticeAttachment', n.attachment_url || n.attachment || '');
      self._setFormMode('notice', true, 'Add Notice', 'Edit Notice');
      var btn = document.getElementById('noticeSaveBtn'); if (btn) btn.innerHTML = '<i class="fas fa-save"></i> Save Notice';
      Admin.scrollToForm('noticeForm');
    });
  },

  async loadPrograms() {
    var programs = await DataStore.get('PROGRAMS') || [];
    programs = (Array.isArray(programs) ? programs : []).slice().sort(function(a,b){ return (a.sort_order||0)-(b.sort_order||0); });
    var container = document.getElementById('programsGrid');
    container.innerHTML = programs.map(function (p) {
      var subjects = Array.isArray(p.subjects) ? p.subjects : [];
      var subsHtml = subjects.length ? ('<div class="program-subjects">' + subjects.map(function (s2, j) {
        return '<div class="subject-row"><label><input type="checkbox" ' + (s2.visible !== false ? 'checked' : '') + ' onchange="Admin.toggleProgramSubject(\'' + escapeAdminAttr(p.id) + '\',' + j + ',this.checked)"> ' + escapeAdminHtml(s2.name || '') + '</label></div>';
      }).join('') + '</div>') : '';
      return '<div class="program-card" data-id="' + escapeAdminAttr(p.id) + '">' +
        '<div class="program-card-head"><h4>' + escapeAdminHtml(p.name || '') + '</h4>' +
        '<label class="inline-check"><input type="checkbox" ' + (p.visible !== false ? 'checked' : '') + ' onchange="Admin.toggleProgramVisible(\'' + escapeAdminAttr(p.id) + '\',this.checked)"> Visible</label></div>' +
        '<p>' + escapeAdminHtml(p.description || '') + '</p>' +
        '<p class="program-meta"><small>Type: ' + escapeAdminHtml(p.type || 'general') + ' | Order: ' + escapeAdminHtml(String(p.sort_order || 0)) + '</small></p>' +
        subsHtml +
        '<div class="item-actions"><button class="btn-edit" onclick="Admin.editProgram(\'' + escapeAdminAttr(p.id) + '\')">Edit</button><button class="btn-delete" onclick="Admin.deleteProgram(\'' + escapeAdminAttr(p.id) + '\')">Delete</button></div></div>';
    }).join('') || '<p>No programs added yet.</p>';
    document.getElementById('programsCount').textContent = programs.length + ' programs';
  },

  _renderProgramSubjectsDraft() {
    var box = document.getElementById('programSubjectsList');
    if (!box) return;
    var items = this._programSubjectsDraft || [];
    box.innerHTML = items.map(function (s, i) {
      return '<div class="subject-edit-row">' +
        '<input type="text" value="' + escapeAdminAttr(s.name || '') + '" placeholder="Subject name" oninput="Admin.updateProgramSubjectDraft(' + i + ',\'name\',this.value)">' +
        '<label class="inline-check"><input type="checkbox" ' + (s.visible !== false ? 'checked' : '') + ' onchange="Admin.updateProgramSubjectDraft(' + i + ',\'visible\',this.checked)"> Visible</label>' +
        '<button type="button" class="btn-delete btn-sm" onclick="Admin.removeProgramSubjectDraft(' + i + ')">Remove</button>' +
      '</div>';
    }).join('') || '<p class="muted-note">No subjects yet. Add subjects for technical/program tracks.</p>';
  },
  addProgramSubjectDraft() { this._programSubjectsDraft = this._programSubjectsDraft || []; this._programSubjectsDraft.push({ name: '', visible: true }); this._renderProgramSubjectsDraft(); },
  updateProgramSubjectDraft(i, field, value) { if (!this._programSubjectsDraft[i]) return; this._programSubjectsDraft[i][field] = value; },
  removeProgramSubjectDraft(i) { this._programSubjectsDraft.splice(i, 1); this._renderProgramSubjectsDraft(); },

  cancelProgramEdit() {
    this._editingProgramId = null;
    this._programSubjectsDraft = [];
    clearForm(['programName', 'programDescription', 'programType', 'programOrder']);
    this._renderProgramSubjectsDraft();
    this._setFormMode('program', false, 'Add Program', 'Edit Program');
    var btn = document.getElementById('programSaveBtn'); if (btn) btn.innerHTML = '<i class="fas fa-plus"></i> Add Program';
  },

  async addProgram() {
    var name = document.getElementById('programName').value.trim();
    if (!name) { showToast('Please enter program name', 'error'); return; }
    var subjects = (this._programSubjectsDraft || []).map(function (s) { return { name: (s.name || '').trim(), visible: s.visible !== false }; }).filter(function (s) { return s.name; });
    var program = {
      name: name,
      description: document.getElementById('programDescription').value,
      visible: true,
      type: document.getElementById('programType').value || 'general',
      sort_order: parseInt(document.getElementById('programOrder').value, 10) || 0,
      subjects: subjects
    };
    try {
      if (this._editingProgramId) {
        var existing = (await DataStore.get('PROGRAMS') || []).find(p => String(p.id) === String(this._editingProgramId));
        if (existing) program.visible = existing.visible !== false;
        await DataStore.update('PROGRAMS', this._editingProgramId, program);
        showToast('Program updated!');
      } else {
        await DataStore.push('PROGRAMS', program);
        showToast('Program added!');
      }
      this.cancelProgramEdit();
      this.loadPrograms(); this.loadDashboard();
    } catch (e) { console.error(e); showToast('Could not save program', 'error'); }
  },

  editProgram(id) {
    var self = this;
    DataStore.get('PROGRAMS').then(function (programs) {
      var p = (programs || []).find(function (x) { return String(x.id) === String(id); });
      if (!p) return;
      self._editingProgramId = id;
      setVal('programName', p.name);
      setVal('programDescription', p.description);
      setVal('programType', p.type || 'general');
      setVal('programOrder', p.sort_order || 0);
      self._programSubjectsDraft = Array.isArray(p.subjects) ? p.subjects.map(function(s){ return { name: s.name || '', visible: s.visible !== false }; }) : [];
      self._renderProgramSubjectsDraft();
      self._setFormMode('program', true, 'Add Program', 'Edit Program');
      var btn = document.getElementById('programSaveBtn'); if (btn) btn.innerHTML = '<i class="fas fa-save"></i> Save Program';
      Admin.scrollToForm('programForm');
    });
  },

  async deleteProgram(id) {
    if (!confirm('Delete this program?')) return;
    var ok = await DataStore.delete('PROGRAMS', id);
    showToast(ok === false ? 'Could not delete program' : 'Program deleted', ok === false ? 'error' : 'success');
    this.loadPrograms(); this.loadDashboard();
  },
  async toggleProgramVisible(id, checked) {
    await DataStore.update('PROGRAMS', id, { visible: !!checked });
  },
  async toggleProgramSubject(id, subjectIndex, checked) {
    var programs = await DataStore.get('PROGRAMS') || [];
    var p = programs.find(function(x){ return String(x.id) === String(id); });
    if (!p || !Array.isArray(p.subjects) || !p.subjects[subjectIndex]) return;
    p.subjects[subjectIndex].visible = !!checked;
    await DataStore.update('PROGRAMS', id, { subjects: p.subjects });
  },

  async loadTeachers() {
    var teachers = await DataStore.get('TEACHERS') || [];
    var container = document.getElementById('teachersGrid');
    container.innerHTML = (Array.isArray(teachers) ? teachers : []).map(function (t) {
      var photo = t.photo_url || t.photo || '';
      var initial = (t.name || 'T').charAt(0);
      var placeholder = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect fill="#1a3a5c" width="100" height="100"/><text x="50" y="60" text-anchor="middle" fill="white" font-size="40">' + initial + '</text></svg>');
      return '<div class="item-card"><img src="' + escapeAdminAttr(photo || placeholder) + '" alt="' + escapeAdminAttr(t.name || '') + '" onerror="this.src=\'' + placeholder + '\'"><div class="item-info"><h4>' + escapeAdminHtml(t.name || '') + '</h4><p>' + escapeAdminHtml(t.subject || t.appointed_subject || '') + '</p><p>' + escapeAdminHtml(t.qualification || '') + '</p><p>' + escapeAdminHtml(t.block || '') + '</p></div><div class="item-actions"><button class="btn-edit" onclick="Admin.editTeacher(\'' + escapeAdminAttr(t.id) + '\')">Edit</button><button class="btn-delete" onclick="Admin.deleteTeacher(\'' + escapeAdminAttr(t.id) + '\')">Delete</button></div></div>';
    }).join('') || '<p>No teachers added yet.</p>';
    document.getElementById('teachersCount').textContent = (teachers || []).length + ' teachers';
  },
  cancelTeacherEdit() { this._editingTeacherId = null; clearForm(['teacherName','teacherSubject','teacherQualification','teacherDesignation','teacherPhoto']); var p=document.getElementById('teacherPreview'); if(p) p.innerHTML=''; this._setFormMode('teacher',false,'Add Teacher','Edit Teacher'); var btn=document.getElementById('teacherSaveBtn'); if(btn) btn.innerHTML='<i class="fas fa-plus"></i> Add Teacher'; },
  async addTeacher() {
    var name = document.getElementById('teacherName').value.trim();
    if (!name) { showToast('Please enter teacher name', 'error'); return; }
    var teacher = { name: name, subject: document.getElementById('teacherSubject').value, qualification: document.getElementById('teacherQualification').value, designation: document.getElementById('teacherDesignation').value, block: document.getElementById('teacherBlock').value };
    var fileInput = document.getElementById('teacherPhoto');
    if (fileInput.files && fileInput.files[0]) teacher.photo_url = await compressImage(fileInput.files[0], 800, 0.72);
    else if (this._editingTeacherId) { var existing = (await DataStore.get('TEACHERS') || []).find(function(x){ return String(x.id) === String(Admin._editingTeacherId); }); if (existing && existing.photo_url) teacher.photo_url = existing.photo_url; }
    try { if (this._editingTeacherId) { await DataStore.update('TEACHERS', this._editingTeacherId, teacher); showToast('Teacher updated!'); } else { await DataStore.push('TEACHERS', teacher); showToast('Teacher added!'); } this.cancelTeacherEdit(); this.loadTeachers(); this.loadDashboard(); } catch (e) { console.error(e); showToast('Could not save teacher (shared portal table)', 'error'); }
  },
  async deleteTeacher(id) { if (!confirm('Delete this teacher? This affects the shared portal table.')) return; var ok = await DataStore.delete('TEACHERS', id); showToast(ok === false ? 'Could not delete teacher (portal/shared table may block delete)' : 'Teacher deleted', ok === false ? 'error' : 'success'); this.loadTeachers(); this.loadDashboard(); },
  editTeacher(id) { var self=this; DataStore.get('TEACHERS').then(function(teachers){ var t=(teachers||[]).find(function(x){ return String(x.id)===String(id); }); if(!t) return; self._editingTeacherId=id; setVal('teacherName', t.name||t.full_name); setVal('teacherSubject', t.subject||t.appointed_subject); setVal('teacherQualification', t.qualification); setVal('teacherDesignation', t.designation||t.teacher_rank||''); setVal('teacherBlock', t.block||'General'); var p=document.getElementById('teacherPreview'); if(p&&t.photo_url) p.innerHTML='<img src="'+escapeAdminAttr(t.photo_url)+'" alt="Teacher">'; self._setFormMode('teacher',true,'Add Teacher','Edit Teacher'); var btn=document.getElementById('teacherSaveBtn'); if(btn) btn.innerHTML='<i class="fas fa-save"></i> Save Teacher'; Admin.scrollToForm('teacherForm'); }); },

  async loadStaff() {
    var staff = await DataStore.get('STAFF') || [];
    var container = document.getElementById('staffGrid');
    container.innerHTML = (Array.isArray(staff) ? staff : []).map(function (s) {
      var photo = s.photo_url || s.photo || '';
      var placeholder = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect fill="#1a3a5c" width="100" height="100"/><text x="50" y="60" text-anchor="middle" fill="white" font-size="40">S</text></svg>');
      return '<div class="item-card"><img src="' + escapeAdminAttr(photo || placeholder) + '" alt="' + escapeAdminAttr(s.name || '') + '" onerror="this.src=\'' + placeholder + '\'"><div class="item-info"><h4>' + escapeAdminHtml(s.name || s.full_name || '') + '</h4><p>' + escapeAdminHtml(s.position || s.role || '') + '</p><p>' + escapeAdminHtml(s.contact || s.phone || '') + '</p></div><div class="item-actions"><button class="btn-edit" onclick="Admin.editStaff(\'' + escapeAdminAttr(s.id) + '\')">Edit</button><button class="btn-delete" onclick="Admin.deleteStaff(\'' + escapeAdminAttr(s.id) + '\')">Delete</button></div></div>';
    }).join('') || '<p>No staff added yet.</p>';
    document.getElementById('staffCount').textContent = (staff || []).length + ' staff';
  },
  cancelStaffEdit() { this._editingStaffId = null; clearForm(['staffName','staffPosition','staffContact','staffPhoto']); var p=document.getElementById('staffPreview'); if(p) p.innerHTML=''; this._setFormMode('staff',false,'Add Staff Member','Edit Staff Member'); var btn=document.getElementById('staffSaveBtn'); if(btn) btn.innerHTML='<i class="fas fa-plus"></i> Add Staff'; },
  async addStaff() {
    var name = document.getElementById('staffName').value.trim(); if (!name) { showToast('Please enter staff name', 'error'); return; }
    var staff = { name: name, position: document.getElementById('staffPosition').value, contact: document.getElementById('staffContact').value };
    var fileInput = document.getElementById('staffPhoto');
    if (fileInput.files && fileInput.files[0]) staff.photo_url = await compressImage(fileInput.files[0], 800, 0.72);
    else if (this._editingStaffId) { var existing = (await DataStore.get('STAFF') || []).find(function(x){ return String(x.id) === String(Admin._editingStaffId); }); if (existing && existing.photo_url) staff.photo_url = existing.photo_url; }
    try { if (this._editingStaffId) { await DataStore.update('STAFF', this._editingStaffId, staff); showToast('Staff updated!'); } else { await DataStore.push('STAFF', staff); showToast('Staff added!'); } this.cancelStaffEdit(); this.loadStaff(); this.loadDashboard(); } catch (e) { console.error(e); showToast('Could not save staff', 'error'); }
  },
  async deleteStaff(id) { if (!confirm('Delete this staff member?')) return; var ok = await DataStore.delete('STAFF', id); showToast(ok === false ? 'Could not delete staff' : 'Staff deleted', ok === false ? 'error' : 'success'); this.loadStaff(); this.loadDashboard(); },
  editStaff(id) { var self=this; DataStore.get('STAFF').then(function(staff){ var s=(staff||[]).find(function(x){ return String(x.id)===String(id); }); if(!s) return; self._editingStaffId=id; setVal('staffName', s.name||s.full_name); setVal('staffPosition', s.position||s.role); setVal('staffContact', s.contact||s.phone); var p=document.getElementById('staffPreview'); if(p&&s.photo_url) p.innerHTML='<img src="'+escapeAdminAttr(s.photo_url)+'" alt="Staff">'; self._setFormMode('staff',true,'Add Staff Member','Edit Staff Member'); var btn=document.getElementById('staffSaveBtn'); if(btn) btn.innerHTML='<i class="fas fa-save"></i> Save Staff'; Admin.scrollToForm('staffForm'); }); },

  async loadGallery() {
    var gallery = await DataStore.get('GALLERY') || [];
    var container = document.getElementById('galleryGrid');
    container.innerHTML = (Array.isArray(gallery) ? gallery : []).map(function (img) {
      var src = img.src || img.image_url || img.url || '';
      return '<div class="gallery-item" data-id="' + escapeAdminAttr(img.id) + '"><img src="' + escapeAdminAttr(src) + '" alt="' + escapeAdminAttr(img.caption || '') + '"><button class="delete-btn" onclick="Admin.deleteGallery(\'' + escapeAdminAttr(img.id) + '\')"><i class="fas fa-trash"></i></button><div class="gallery-meta"><span>' + escapeAdminHtml(img.category || '') + '</span><button type="button" class="btn-edit btn-xs" onclick="Admin.editGallery(\'' + escapeAdminAttr(img.id) + '\')">Edit</button></div></div>';
    }).join('') || '<p>No gallery images yet.</p>';
    document.getElementById('galleryCount').textContent = (gallery || []).length + ' images';
  },
  cancelGalleryEdit() { this._editingGalleryId = null; clearForm(['galleryCaption','galleryImage']); var c=document.getElementById('galleryCategory'); if(c) c.value='friday'; this._setFormMode('gallery', false, 'Add Activity Photos', 'Edit Gallery Photo'); var btn=document.getElementById('gallerySaveBtn'); if(btn) btn.innerHTML='<i class="fas fa-plus"></i> Upload Photos'; },
  async addGallery() {
    var fileInput = document.getElementById('galleryImage'); var category = document.getElementById('galleryCategory').value; var caption = document.getElementById('galleryCaption').value;
    if (this._editingGalleryId) {
      var existing = (await DataStore.get('GALLERY') || []).find(function(x){ return String(x.id) === String(Admin._editingGalleryId); });
      if (!existing) { showToast('Gallery item not found', 'error'); return; }
      var patch = { category: category, caption: caption, title: caption };
      if (fileInput.files && fileInput.files[0]) { var img = await compressImage(fileInput.files[0], 1200, 0.72); patch.src = img; patch.image_url = img; patch.url = img; }
      await DataStore.update('GALLERY', this._editingGalleryId, patch); showToast('Gallery item updated!'); this.cancelGalleryEdit(); this.loadGallery(); this.loadDashboard(); return;
    }
    if (!fileInput.files.length) { showToast('Please select images', 'error'); return; }
    for (var i = 0; i < fileInput.files.length; i++) { var imgData = await compressImage(fileInput.files[i], 1200, 0.72); await DataStore.push('GALLERY', { src: imgData, image_url: imgData, url: imgData, category: category, caption: caption, title: caption, date: new Date().toISOString().split('T')[0] }); }
    showToast('Images added to gallery!'); this.cancelGalleryEdit(); this.loadGallery(); this.loadDashboard();
  },
  editGallery(id) { var self=this; DataStore.get('GALLERY').then(function(items){ var g=(items||[]).find(function(x){ return String(x.id)===String(id); }); if(!g) return; self._editingGalleryId=id; setVal('galleryCaption', g.caption||g.title||''); setVal('galleryCategory', g.category||'friday'); self._setFormMode('gallery', true, 'Add Activity Photos', 'Edit Gallery Photo'); var btn=document.getElementById('gallerySaveBtn'); if(btn) btn.innerHTML='<i class="fas fa-save"></i> Save Photo'; Admin.scrollToForm('galleryPhotosForm'); }); },
  async deleteGallery(id) { if (!confirm('Delete this image?')) return; var ok = await DataStore.delete('GALLERY', id); showToast(ok === false ? 'Could not delete image' : 'Image deleted', ok === false ? 'error' : 'success'); this.loadGallery(); this.loadDashboard(); },

  async loadWorks() {
    var works = await DataStore.get('STUDENT_WORKS') || [];
    if (!Array.isArray(works)) works = [];
    var container = document.getElementById('worksList');
    if (!container) return;
    var cats = { articles: 'Student Articles', poems: 'Poems & Stories', drawings: 'Student Drawings', friday: 'Friday Programs', lab: 'Lab Works', interhouse: 'Inter-house' };
    container.innerHTML = works.map(function (w) {
      var byline = [w.author, w.grade].filter(Boolean).join(' · ');
      return '<div class="work-item notice-item"><div><strong>' + escapeAdminHtml(w.title || 'Untitled') + '</strong><br><small>' + escapeAdminHtml(cats[w.category] || w.category || 'Student Articles') + (byline ? ' | ' + escapeAdminHtml(byline) : '') + '</small><br><span style="font-size:0.8rem;color:var(--text-muted)">' + escapeAdminHtml((w.body || '').slice(0, 120)) + '</span></div><div class="item-actions"><button class="btn-edit" onclick="Admin.editWork(\'' + escapeAdminAttr(w.id) + '\')">Edit</button><button class="btn-delete" onclick="Admin.deleteWork(\'' + escapeAdminAttr(w.id) + '\')">Delete</button></div></div>';
    }).join('') || '<p>No student works published yet.</p>';
    var count = document.getElementById('worksCount'); if (count) count.textContent = works.length + ' works';
    var dash = document.getElementById('dashStudentWorks'); if (dash) dash.textContent = works.length;
  },
  cancelWorkEdit() { this._editingWorkId = null; clearForm(['workTitle','workAuthor','workGrade','workBody','workImage']); var t=document.getElementById('workFormTitle'); if(t) t.textContent='Write Student Work'; var p=document.getElementById('workImagePreview'); if(p) p.innerHTML=''; var btn=document.getElementById('workSaveBtn'); if(btn) btn.innerHTML='<i class="fas fa-save"></i> Publish Student Work'; },
  async saveWork() {
    var title = document.getElementById('workTitle').value.trim(); var body = document.getElementById('workBody').value.trim();
    if (!title || !body) { showToast('Please enter a title and the full writing', 'error'); return; }
    var work = { title: title, category: document.getElementById('workCategory').value, author: document.getElementById('workAuthor').value.trim(), grade: document.getElementById('workGrade').value.trim(), body: body };
    var fileInput = document.getElementById('workImage');
    if (fileInput.files && fileInput.files[0]) work.image_url = await compressImage(fileInput.files[0], 1200, 0.72);
    else if (this._editingWorkId) { var all = await DataStore.get('STUDENT_WORKS') || []; var prev = (Array.isArray(all)?all:[]).find(function(w){ return String(w.id)===String(Admin._editingWorkId); }); if (prev && prev.image_url) work.image_url = prev.image_url; }
    try { if (this._editingWorkId) { await DataStore.update('STUDENT_WORKS', this._editingWorkId, work); showToast('Student work updated!'); } else { await DataStore.push('STUDENT_WORKS', work); showToast('Student work published!'); } this.cancelWorkEdit(); this.loadWorks(); this.loadDashboard(); } catch(e){ console.error(e); showToast('Could not save student work','error'); }
  },
  editWork(id) { var self=this; DataStore.get('STUDENT_WORKS').then(function(works){ var w=(works||[]).find(function(x){ return String(x.id)===String(id); }); if(!w) return; self._editingWorkId=id; setVal('workTitle', w.title); setVal('workCategory', w.category||'articles'); setVal('workAuthor', w.author); setVal('workGrade', w.grade); setVal('workBody', w.body); var p=document.getElementById('workImagePreview'); if(p&&w.image_url) p.innerHTML='<img src="'+escapeAdminAttr(w.image_url)+'" alt="Work image">'; var t=document.getElementById('workFormTitle'); if(t) t.textContent='Edit Student Work'; var btn=document.getElementById('workSaveBtn'); if(btn) btn.innerHTML='<i class="fas fa-save"></i> Save Student Work'; Admin.scrollToForm('studentWorkForm'); }); },
  async deleteWork(id) { if (!confirm('Delete this student work?')) return; var ok = await DataStore.delete('STUDENT_WORKS', id); showToast(ok===false ? 'Could not delete student work':'Student work deleted', ok===false?'error':'success'); this.loadWorks(); this.loadDashboard(); },

  async loadEvents() {
    var events = await DataStore.get('EVENTS') || [];
    var container = document.getElementById('eventsList');
    container.innerHTML = (Array.isArray(events)?events:[]).map(function(e){
      var date = e.date || e.date_bs || '';
      return '<div class="event-item"><div><strong>'+escapeAdminHtml(e.title||'')+'</strong><br><small>'+escapeAdminHtml(date)+(e.category ? ' | '+escapeAdminHtml(e.category):'')+'</small>'+(e.description?'<br><small>'+escapeAdminHtml(e.description)+'</small>':'')+'</div><div class="item-actions"><button class="btn-edit" onclick="Admin.editEvent(\''+escapeAdminAttr(e.id)+'\')">Edit</button><button class="btn-delete" onclick="Admin.deleteEvent(\''+escapeAdminAttr(e.id)+'\')">Delete</button></div></div>';
    }).join('') || '<p>No events added yet.</p>';
    document.getElementById('eventsCount').textContent = (events||[]).length + ' events';
  },
  cancelEventEdit() { this._editingEventId=null; clearForm(['eventTitle','eventDate','eventDescription','eventImage']); var c=document.getElementById('eventCategory'); if(c) c.value='event'; var p=document.getElementById('eventImagePreview'); if(p) p.innerHTML=''; this._setFormMode('event',false,'Add Event','Edit Event'); var btn=document.getElementById('eventSaveBtn'); if(btn) btn.innerHTML='<i class="fas fa-plus"></i> Add Event'; },
  async addEvent() {
    var title = document.getElementById('eventTitle').value.trim(); if (!title) { showToast('Please enter event title','error'); return; }
    var ev = { title:title, date: document.getElementById('eventDate').value, category: (document.getElementById('eventCategory')||{}).value || 'event', description: document.getElementById('eventDescription').value };
    ev.date_bs = ev.date ? (typeof adToBsStr === 'function' ? adToBsStr(ev.date) : '') : '';
    var fileInput = document.getElementById('eventImage');
    if (fileInput.files && fileInput.files[0]) ev.image_url = await compressImage(fileInput.files[0], 1200, 0.72);
    else if (this._editingEventId) { var existing = (await DataStore.get('EVENTS')||[]).find(function(x){ return String(x.id)===String(Admin._editingEventId); }); if (existing && existing.image_url) ev.image_url = existing.image_url; }
    try { if (this._editingEventId) { await DataStore.update('EVENTS', this._editingEventId, ev); showToast('Event updated!'); } else { await DataStore.push('EVENTS', ev); showToast('Event added!'); } this.cancelEventEdit(); this.loadEvents(); this.loadDashboard(); } catch(e){ console.error(e); showToast('Could not save event','error'); }
  },
  editEvent(id) { var self=this; DataStore.get('EVENTS').then(function(events){ var e=(events||[]).find(function(x){ return String(x.id)===String(id); }); if(!e) return; self._editingEventId=id; setVal('eventTitle', e.title); setVal('eventDate', e.date); setVal('eventDescription', e.description); setVal('eventCategory', e.category||'event'); var p=document.getElementById('eventImagePreview'); if(p&&e.image_url) p.innerHTML='<img src="'+escapeAdminAttr(e.image_url)+'" alt="Event">'; self._setFormMode('event',true,'Add Event','Edit Event'); var btn=document.getElementById('eventSaveBtn'); if(btn) btn.innerHTML='<i class="fas fa-save"></i> Save Event'; Admin.scrollToForm('eventForm'); }); },
  async deleteEvent(id) { if (!confirm('Delete this event?')) return; var ok = await DataStore.delete('EVENTS', id); showToast(ok===false?'Could not delete event':'Event deleted', ok===false?'error':'success'); this.loadEvents(); this.loadDashboard(); },

  async loadTestimonials() {
    var testimonials = await DataStore.get('TESTIMONIALS') || [];
    var container = document.getElementById('testimonialsGrid');
    function card(t) {
      var photo=t.photo_url||t.photo||'';
      var placeholder='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect fill="#f5a623" width="100" height="100"/><text x="50" y="60" text-anchor="middle" fill="white" font-size="40">T</text></svg>');
      var quote = String(t.quote || '');
      var shortQuote = quote.length > 140 ? quote.slice(0, 140).trim() + '...' : quote;
      return '<div class="testimonial-row"><img src="'+escapeAdminAttr(photo||placeholder)+'" alt="'+escapeAdminAttr(t.name||'')+'" onerror="this.src=\''+placeholder+'\'"><div class="testimonial-body"><h4>'+escapeAdminHtml(t.name||'')+'</h4><span class="trole">'+escapeAdminHtml(t.role||'')+'</span><p class="tquote" title="'+escapeAdminAttr(quote)+'">"'+escapeAdminHtml(shortQuote)+'"</p></div><div class="item-actions"><button class="btn-edit" onclick="Admin.editTestimonial(\''+escapeAdminAttr(t.id)+'\')">Edit</button><button class="btn-delete" onclick="Admin.deleteTestimonial(\''+escapeAdminAttr(t.id)+'\')">Delete</button></div></div>';
    }
    if (Array.isArray(testimonials) && testimonials.length) container.innerHTML = testimonials.map(card).join(''); else container.innerHTML = '<p>No testimonials yet.</p>';
    document.getElementById('testimonialsCount').textContent = (testimonials||[]).length + ' testimonials';
    var dash = document.getElementById('dashTestimonials'); if (dash) dash.textContent = (testimonials||[]).length;
  },
  cancelTestimonialEdit() { this._editingTestimonialId=null; clearForm(['testimonialName','testimonialDesignation','testimonialMessage','testimonialPhoto']); var p=document.getElementById('testimonialPhotoPreview'); if(p) p.innerHTML=''; this._setFormMode('testimonial', false, 'Add Testimonial', 'Edit Testimonial'); var btn=document.getElementById('testimonialSaveBtn'); if(btn) btn.innerHTML='<i class="fas fa-plus"></i> Add Testimonial'; },
  async addTestimonial() {
    var name = document.getElementById('testimonialName').value.trim(); if (!name) { showToast('Please enter name','error'); return; }
    var t = { name:name, role: document.getElementById('testimonialDesignation').value, quote: document.getElementById('testimonialMessage').value };
    var fileInput = document.getElementById('testimonialPhoto');
    if (fileInput.files && fileInput.files[0]) t.photo_url = await compressImage(fileInput.files[0], 600, 0.72);
    else if (this._editingTestimonialId) { var existing=(await DataStore.get('TESTIMONIALS')||[]).find(function(x){ return String(x.id)===String(Admin._editingTestimonialId); }); if(existing&&existing.photo_url) t.photo_url=existing.photo_url; }
    try { if (this._editingTestimonialId) { await DataStore.update('TESTIMONIALS', this._editingTestimonialId, t); showToast('Testimonial updated!'); } else { await DataStore.push('TESTIMONIALS', t); showToast('Testimonial saved!'); } this.cancelTestimonialEdit(); await this.loadTestimonials(); this.loadDashboard(); } catch(e){ console.error(e); showToast('Could not save testimonial','error'); }
  },
  editTestimonial(id) { var self=this; DataStore.get('TESTIMONIALS').then(function(items){ var t=(items||[]).find(function(x){ return String(x.id)===String(id); }); if(!t) return; self._editingTestimonialId=id; setVal('testimonialName', t.name); setVal('testimonialDesignation', t.role||t.designation); setVal('testimonialMessage', t.quote||t.message); var p=document.getElementById('testimonialPhotoPreview'); if(p&&t.photo_url) p.innerHTML='<img src="'+escapeAdminAttr(t.photo_url)+'" alt="Testimonial">'; self._setFormMode('testimonial',true,'Add Testimonial','Edit Testimonial'); var btn=document.getElementById('testimonialSaveBtn'); if(btn) btn.innerHTML='<i class="fas fa-save"></i> Save Testimonial'; Admin.scrollToForm('testimonialForm'); }); },
  async deleteTestimonial(id) { if (!confirm('Delete this testimonial?')) return; var ok = await DataStore.delete('TESTIMONIALS', id); showToast(ok===false?'Could not delete testimonial':'Testimonial deleted', ok===false?'error':'success'); await this.loadTestimonials(); this.loadDashboard(); },

  async loadMarquee() {
    var marquee = await DataStore.get('MARQUEE') || { enabled: true, items: [], text: '' };
    var enabledCheck = document.getElementById('marqueeEnabled'); if (enabledCheck) enabledCheck.checked = marquee.enabled !== false;
    setVal('marqueeText', marquee.text || '');
    var container = document.getElementById('marqueeList');
    var items = Array.isArray(marquee.items) ? marquee.items : [];
    container.innerHTML = items.map(function (item, i) {
      return '<div class="marquee-item"><span>' + escapeAdminHtml(item.text || '') + '</span><div class="item-actions"><button class="btn-edit" onclick="Admin.editMarqueeItem(' + i + ')">Edit</button><button class="btn-delete" onclick="Admin.deleteMarqueeItem(' + i + ')">Delete</button></div></div>';
    }).join('') || '<p>No marquee items yet.</p>';
    document.getElementById('marqueeCount').textContent = items.length + ' items';
  },
  async addMarqueeItem() {
    var text = document.getElementById('marqueeItemText').value.trim();
    if (!text) { showToast('Please enter text', 'error'); return; }
    var marquee = await DataStore.get('MARQUEE') || { enabled: true, items: [], text: '' };
    var items = Array.isArray(marquee.items) ? marquee.items.slice() : [];
    if (this._editingMarqueeIndex !== null && this._editingMarqueeIndex !== undefined && items[this._editingMarqueeIndex]) items[this._editingMarqueeIndex] = { text: text };
    else items.push({ text: text });
    marquee.items = items;
    await DataStore.set('MARQUEE', marquee);
    this._editingMarqueeIndex = null;
    var btn=document.getElementById('marqueeAddBtn'); if(btn) btn.innerHTML='<i class="fas fa-plus"></i> Add Item';
    var cancel=document.getElementById('marqueeCancelBtn'); if(cancel) cancel.style.display='none';
    document.getElementById('marqueeItemText').value = '';
    showToast('Marquee saved!');
    this.loadMarquee();
  },
  editMarqueeItem(index) { var self=this; DataStore.get('MARQUEE').then(function(m){ var items=Array.isArray(m&&m.items)?m.items:[]; if(!items[index]) return; self._editingMarqueeIndex=index; setVal('marqueeItemText', items[index].text||''); var btn=document.getElementById('marqueeAddBtn'); if(btn) btn.innerHTML='<i class="fas fa-save"></i> Save Item'; var cancel=document.getElementById('marqueeCancelBtn'); if(cancel) cancel.style.display='inline-flex'; Admin.scrollToForm('marqueeForm'); }); },
  cancelMarqueeEdit() { this._editingMarqueeIndex=null; setVal('marqueeItemText',''); var btn=document.getElementById('marqueeAddBtn'); if(btn) btn.innerHTML='<i class="fas fa-plus"></i> Add Item'; var cancel=document.getElementById('marqueeCancelBtn'); if(cancel) cancel.style.display='none'; },
  async deleteMarqueeItem(index) { var marquee = await DataStore.get('MARQUEE') || { enabled: true, items: [], text: '' }; var items = Array.isArray(marquee.items)?marquee.items.slice():[]; items.splice(index, 1); marquee.items = items; await DataStore.set('MARQUEE', marquee); this.loadMarquee(); },
  async saveMarqueeSettings() { var marquee = await DataStore.get('MARQUEE') || { enabled: true, items: [], text: '' }; marquee.enabled = document.getElementById('marqueeEnabled').checked; marquee.text = document.getElementById('marqueeText').value; await DataStore.set('MARQUEE', marquee); showToast('Marquee settings saved!'); },

  async _getAdmissions() {
    try {
      var res = await supabase.select('admissions', { order: 'submitted_at.desc', select: 'id,studentName,applyClass,fatherName,status,submitted_at,district,phone,fatherPhone,motherName,municipality,ward,tole,dob,gender,prevSchool' });
      if (res && !res.error && Array.isArray(res.data)) return res.data.map(function(a){ return DataStore._fromRemote ? DataStore._fromRemote('ADMISSIONS', a) : a; });
    } catch (e) {}
    try { return JSON.parse(localStorage.getItem('sss_admissions') || '[]'); } catch(e2) { return []; }
  },

  async loadAdmissions() {
    var admissions = await this._getAdmissions();
    var container = document.getElementById('admissionsList');
    container.innerHTML = (admissions || []).map(function (a) {
      var status = a.status || 'pending';
      return '<div class="admission-item">' +
        '<div><strong>' + escapeAdminHtml(a.studentName || a.name || '') + '</strong> - Class ' + escapeAdminHtml(a.applyClass || a.class || '') +
        '<br><small>' + escapeAdminHtml(a.district || '') + ' | ' + escapeAdminHtml(a.fatherName || a.father || '') + (a.fatherPhone ? ' | ' + escapeAdminHtml(a.fatherPhone) : '') + '</small></div>' +
        '<div class="item-actions">' +
          '<select class="status-select" onchange="Admin.updateAdmissionStatus(\'' + escapeAdminAttr(a.id || '') + '\', this.value)">' +
            ['pending','reviewed','accepted','rejected'].map(function(s){ return '<option value="'+s+'"'+(status===s?' selected':'')+'>'+s+'</option>'; }).join('') +
          '</select>' +
          '<button class="btn-delete" onclick="Admin.deleteAdmission(\'' + escapeAdminAttr(a.id || '') + '\')">Delete</button>' +
        '</div></div>';
    }).join('') || '<p class="empty-state">No admission inquiries yet.</p>';
    var total = admissions.length;
    var pending = admissions.filter(function (a) { return (a.status || 'pending') === 'pending'; }).length;
    var reviewed = admissions.filter(function (a) { return (a.status || 'pending') === 'reviewed'; }).length;
    setText('admissionsTotal', total); setText('admissionsPending', pending); setText('admissionsReviewed', reviewed);
    setText('dashAdmissions', total);
  },

  async updateAdmissionStatus(id, status) {
    if (!id) return;
    try {
      var res = await supabase.update('admissions', id, { status: status }, { returnColumns: ['id'] });
      if (res && res.error) throw res.error;
    } catch (e) {
      var local = JSON.parse(localStorage.getItem('sss_admissions') || '[]');
      var idx = local.findIndex(function(a){ return String(a.id) === String(id); });
      if (idx !== -1) { local[idx].status = status; localStorage.setItem('sss_admissions', JSON.stringify(local)); }
    }
    showToast('Admission status updated');
    this.loadAdmissions();
  },

  async deleteAdmission(id) {
    if (!id || !confirm('Delete this admission application?')) return;
    try { var res = await supabase.delete('admissions', id); if (res && res.error) throw res.error; }
    catch (e) {
      var local = JSON.parse(localStorage.getItem('sss_admissions') || '[]').filter(function(a){ return String(a.id) !== String(id); });
      localStorage.setItem('sss_admissions', JSON.stringify(local));
    }
    showToast('Admission deleted');
    this.loadAdmissions();
  }
};

function escapeAdminHtml(val) {
  return String(val == null ? '' : val)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function escapeAdminAttr(val) { return escapeAdminHtml(val).replace(/`/g, '&#96;'); }
function setVal(id, val) { var el = document.getElementById(id); if (el) { el.value = val || ''; if (el.type === 'date' && window.updateBsDate) updateBsDate(el); } }
function setText(id, val) { var el = document.getElementById(id); if (el) el.textContent = String(val); }
function clearForm(ids) { ids.forEach(function (id) { var el = document.getElementById(id); if (el) { if (el.type === 'file') el.value = ''; else el.value = ''; if (el.type === 'date' && window.updateBsDate) updateBsDate(el); } }); }
function toggleSidebar() { var sidebar = document.getElementById('sidebar'); var overlay = document.getElementById('sidebarOverlay'); var btn = document.getElementById('sidebarToggle'); var open = sidebar && !sidebar.classList.contains('show'); if (sidebar) sidebar.classList.toggle('show', open); if (overlay) overlay.classList.toggle('show', open); document.body.classList.toggle('sidebar-open', open); if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false'); }
function closeModal() { document.getElementById('editModal').classList.add('hidden'); }
document.addEventListener('DOMContentLoaded', function () { Admin.init(); var toggleBtn = document.getElementById('sidebarToggle'); if (toggleBtn) toggleBtn.addEventListener('click', toggleSidebar); try { var last = localStorage.getItem('sss_admin_last_section'); if (last && sessionStorage.getItem('sss_admin_auth') === 'true' && document.getElementById(last)) { switchTab(last); } } catch (e) {} });
function exportAdmissions() { Admin._getAdmissions().then(function(admissions){ if (!admissions.length) { alert('No admissions to export'); return; } var csv = 'Name,DOB,Gender,Class,Father Name,Phone,District,Municipality,Status\n'; admissions.forEach(function(a){ csv += [(a.studentName||a.name||''),(a.dob||''),(a.gender||''),(a.applyClass||a.class||''),(a.fatherName||a.father||''),(a.fatherPhone||''),(a.district||''),(a.municipality||''),(a.status||'pending')].map(function(v){ v=String(v==null?'':v).replace(/"/g,'""'); return /[",\n]/.test(v)?'"'+v+'"':v; }).join(',') + '\n'; }); var blob = new Blob([csv], { type: 'text/csv' }); var url = URL.createObjectURL(blob); var a = document.createElement('a'); a.href = url; a.download = 'admissions_' + new Date().toISOString().split('T')[0] + '.csv'; a.click(); }); }
function clearAllAdmissions() { if (!confirm('Clear all admission applications? This cannot be undone.')) return; DataStore.clear('ADMISSIONS').then(function(){ Admin.loadAdmissions(); showToast('All admissions cleared!'); }); }
function previewImage(input, previewId) { var preview = document.getElementById(previewId); if (!preview) return; if (input.files && input.files[0]) { var reader = new FileReader(); reader.onload = function (e) { preview.innerHTML = '<img src="' + e.target.result + '" alt="Preview">'; }; reader.readAsDataURL(input.files[0]); } }
function switchTab(section) { if (section === 'activities' || section === 'studentWorks' || section === 'galleryPhotos') section = 'gallery'; var sectionEl = document.getElementById(section); if (!sectionEl) return; document.querySelectorAll('.admin-section').forEach(function (s) { s.classList.remove('active'); }); sectionEl.classList.add('active'); document.querySelectorAll('.nav-item').forEach(function (n) { n.classList.remove('active'); }); var navItem = document.querySelector('.nav-item[data-section="' + section + '"]'); if (navItem) navItem.classList.add('active'); var title = navItem ? navItem.textContent.trim() : section; var crumb = document.getElementById('sectionTitle'); if (crumb) crumb.textContent = title; document.title = title + ' - Admin | Shree Saraswati Secondary School'; if (section === 'dashboard') Admin.loadDashboard(); else if (section === 'admissions') Admin.loadAdmissions(); else if (section === 'settings') Admin.loadSettings(); else if (section === 'homepage') Admin.loadHomepageVisibility(); else if (section === 'sectionTexts') Admin.loadSectionTexts(); else if (section === 'gallery') { Admin.loadGallery(); Admin.loadWorks(); } try { localStorage.setItem('sss_admin_last_section', section); } catch (e) {} if (window.innerWidth < 769) Admin.closeSidebar(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
