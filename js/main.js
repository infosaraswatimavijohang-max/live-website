var App = {
  currentSlide: 0,
  slideInterval: null,
  countersStarted: false,
  _loaded: {},
  _settings: null,
  _homepageVisibility: {},

  async init() {
    try {
      const visibility = await DataStore.get('HOMEPAGE_VISIBILITY');
      this._homepageVisibility = visibility || {};
      
      this.renderSplitHero();
      this.setupNavigation();
      this.setupAdmissionForm();
      this.setupScrollReveal();
      this.setupHeaderScroll();
      this.setupParallax();
      var cy = document.getElementById('currentYear');
      if (cy) cy.textContent = new Date().getFullYear();

      const settings = await DataStore.get('SETTINGS');
      this._settings = settings || {};
      await this.renderHeader();
      await this.renderFooter();
      this.renderContact();
      if (!this.isSectionVisible('contact')) this.hideSection('contact');
      this.loadSectionTexts();

      if (this.isSectionVisible('hero')) {
        await this.renderHeroSlides();
      } else {
        this.hideSection('home');
      }

      const sections = [
        { id: 'about', el: 'about', render: 'renderAbout' },
        { id: 'stats', el: 'stats', render: 'renderStats' },
        { id: 'notices', el: 'notices', render: 'renderNotices' },
        { id: 'teachers', el: 'teachers', render: 'renderTeachers' },
        { id: 'staff', el: 'staff', render: 'renderStaff' },
        { id: 'events', el: 'calendar', render: 'renderSchoolCalendar' },
        { id: 'testimonials', el: 'testimonials', render: 'renderTestimonials' },
        { id: 'admission', el: 'admission', render: 'renderAdmission' },
      ];

      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduced || !('IntersectionObserver' in window)) {
        for (const sec of sections) {
          if (this.isSectionVisible(sec.id)) {
            await this[sec.render]();
          } else {
            this.hideSection(sec.el);
          }
        }
      } else {
        this._lazyLoadSections(sections);
      }
      if (this._handleHash) this._handleHash(true);
    } catch (e) {
      console.error('Error initializing app:', e);
    }
  },

  isSectionVisible(sectionId) {
    const v = this._homepageVisibility;
    if (Object.keys(v).length === 0) return true;
    return v[sectionId] !== false;
  },

  hideSection(sectionId) {
    const el = document.getElementById(sectionId);
    if (el) el.style.display = 'none';
    document.querySelectorAll('a[href="#' + sectionId + '"]').forEach(function (a) { a.style.display = 'none'; });
  },

  async loadSectionTexts() {
    var texts = {};
    try {
      var settings = await DataStore.get('SETTINGS');
      if (settings && settings.section_texts) texts = settings.section_texts;
    } catch (e) {}
    if (!Object.keys(texts || {}).length) {
      try {
        var res = await supabase.select('site_settings', { select: 'section_texts', limit: 1 });
        if (res && !res.error && res.data && res.data.length && res.data[0].section_texts) {
          texts = typeof res.data[0].section_texts === 'string' ? JSON.parse(res.data[0].section_texts) : res.data[0].section_texts;
        }
      } catch (e2) {}
    }
    if (!Object.keys(texts || {}).length) {
      try { texts = JSON.parse(localStorage.getItem('sss_section_texts') || '{}') || {}; } catch (e3) { texts = {}; }
    }
    Object.keys(texts || {}).forEach(function (key) {
      var el = document.getElementById('st-' + key);
      if (el && texts[key]) el.textContent = texts[key];
    });
    // hydrate common header/footer/contact fields when present on non-home pages too
    var settings = this._settings || {};
    var pairs = { schoolName: settings.schoolName, schoolTagline: settings.tagline, footerSchoolName: settings.schoolName, footerTagline: settings.tagline, footerAddress: settings.address, contactAddress: settings.address };
    Object.keys(pairs).forEach(function(id){ var el=document.getElementById(id); if(el && pairs[id]) el.textContent = pairs[id]; });
    var logo = settings.logo || 'assets/images/School circular logo.webp';
    ['schoolLogo','footerLogo'].forEach(function(id){ var el=document.getElementById(id); if(el && !el.dataset.locked) el.src = logo; });
  },

  _lazyLoadSections(sections) {
    const io = new IntersectionObserver(async (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const sectionId = entry.target.id;
          if (this._loaded[sectionId]) { io.unobserve(entry.target); continue; }
          
          if (!this.isSectionVisible(sectionId)) {
            this.hideSection(sectionId);
            io.unobserve(entry.target);
            continue;
          }
          
          this._loaded[sectionId] = true;
          io.unobserve(entry.target);
          const sec = sections.find(s => s.el === sectionId || s.id === sectionId);
          if (sec) {
            try { await this[sec.render](); } catch (e) { console.error('Error loading ' + sec.render, e); }
          }
        }
      }
    }, { threshold: 0.05, rootMargin: '0px 0px 200px 0px' });

    sections.forEach(sec => {
      const el = document.getElementById(sec.el) || document.querySelector('[data-section="' + sec.el + '"]');
      if (el) io.observe(el);
    });
  },

  setupScrollReveal() {
    var prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || !('IntersectionObserver' in window)) {
      document.querySelectorAll('[data-reveal]').forEach(function (el) { el.classList.add('in-view'); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('in-view');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -30px 0px' });
    document.querySelectorAll('[data-reveal]').forEach(function (el) { io.observe(el); });
  },

  setupParallax() {
    var hero = document.querySelector('.hero');
    if (!hero) return;
    var slides = hero.querySelectorAll('.hero-slide');
    if (!slides.length) return;
    var currentIndex = 0;

    function cycleSlides() {
      var prev = slides[currentIndex];
      var next = (currentIndex + 1) % slides.length;
      prev.classList.remove('active');
      slides[next].classList.add('active');
      currentIndex = next;
    }
    this._parallaxInterval = setInterval(cycleSlides, 5000);

    var heroEl = hero;
    heroEl.addEventListener('mouseenter', function () { clearInterval(App._parallaxInterval); App._parallaxInterval = null; });
    heroEl.addEventListener('mouseleave', function () { if (!App._parallaxInterval) App._parallaxInterval = setInterval(cycleSlides, 5000); });
    var prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    this._parallaxHandler = function () {
      var rect = hero.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < window.innerHeight) {
        var progress = Math.min(1, Math.max(0, -rect.top / (hero.offsetHeight * 0.5)));
        var scale = 1.05 + progress * 0.06;
        slides.forEach(function(s) { s.style.transform = 'scale(' + scale + ')'; });
      }
    };
    window.addEventListener('scroll', this._parallaxHandler, { passive: true });
  },

  cleanupParallax() {
    if (this._parallaxInterval) { clearInterval(this._parallaxInterval); this._parallaxInterval = null; }
    if (this._parallaxHandler) { window.removeEventListener('scroll', this._parallaxHandler); this._parallaxHandler = null; }
  },

  setupHeaderScroll() {
    var header = document.getElementById('header');
    if (!header) return;
    var progressBar = document.createElement('div');
    progressBar.className = 'scroll-progress';
    document.body.prepend(progressBar);
    var backBtn = document.createElement('button');
    backBtn.className = 'back-to-top';
    backBtn.setAttribute('aria-label', 'Back to top');
    backBtn.innerHTML = '<i class="fas fa-arrow-up"></i>';
    document.body.appendChild(backBtn);
    backBtn.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });
    var ticking = false;
    window.addEventListener('scroll', function () {
      if (!ticking) {
        requestAnimationFrame(function () {
          var st = window.scrollY;
          var dh = document.documentElement.scrollHeight - window.innerHeight;
          if (dh > 0) progressBar.style.width = (st / dh * 100) + '%';
          header.classList.toggle('scrolled', st > 80);
          backBtn.classList.toggle('visible', st > 400);
          ticking = false;
        });
        ticking = true;
      }
    }, { passive: true });
  },

  renderSplitHero() {
    var container = document.getElementById('heroSplit');
    if (!container) return;
    var name = 'Shree Saraswati';
    var letters = name.split('');
    var html = '';
    letters.forEach(function (l, i) {
      if (l === ' ') {
        html += '<span class="hero-split-letter space"></span>';
      } else {
        html += '<span class="hero-split-letter" style="animation-delay:' + (i * 0.08) + 's">' + l + '</span>';
      }
    });
    html += '<span class="hero-split-letter" style="animation-delay:' + (letters.length * 0.08 + 0.1) + 's;color:var(--gold)">Secondary</span>';
    html += '<span class="hero-split-letter space"></span>';
    html += '<span class="hero-split-letter" style="animation-delay:' + (letters.length * 0.08 + 0.2) + 's">School</span>';
    container.innerHTML = html;
  },

  renderHeader() {
    var settings = this._settings || {};
    var logoEl = document.getElementById('schoolLogo');
    if (logoEl) logoEl.src = settings.logo || 'assets/images/School circular logo.webp';
    var nameEl = document.getElementById('schoolName');
    if (nameEl) nameEl.textContent = settings.schoolName || 'Shree Saraswati Secondary School';
    var taglineEl = document.getElementById('schoolTagline');
    if (taglineEl) taglineEl.textContent = settings.tagline || '\u0936\u093f\u0915\u094d\u0937\u093e \u0928\u0948 \u0938\u0936\u0915\u094d\u0924\u093f\u0915\u0930\u0923';
  },

  renderAbout() { return Promise.all([DataStore.get('ABOUT'), DataStore.get('STATS')]).then(function (res) {
    var about = res[0]; var stats = res[1] || {};
    if (Array.isArray(about)) about = about[0] || null;
    about = about || {};
    var settings = App._settings || {};
    var estEl = document.getElementById('establishedDate');
    if (estEl) estEl.textContent = settings.established || '2016 BS 17th Bhadra';
    var histEl = document.getElementById('aboutHistory') || document.getElementById('schoolHistory');
    if (histEl && (about.history || about.school_history)) histEl.textContent = about.history || about.school_history;
    var presentEl = document.getElementById('schoolPresent');
    if (presentEl && about.present_details) presentEl.textContent = about.present_details;
    var visEl = document.getElementById('aboutVision');
    if (visEl && (about.vision || about.vision_text)) visEl.textContent = about.vision || about.vision_text;
    var missEl = document.getElementById('aboutMission');
    if (missEl && (about.mission || about.mission_text)) missEl.textContent = about.mission || about.mission_text;
    var valEl = document.getElementById('aboutValues');
    if (valEl && (about.values || about.values_text)) valEl.textContent = about.values || about.values_text;
    var pnEl = document.getElementById('principalName');
    if (pnEl && (about.principal_name || about.principalName)) pnEl.textContent = about.principal_name || about.principalName;
    var pmEl = document.getElementById('principalMessage');
    if (pmEl && (about.principal_message || about.principalMessage)) pmEl.textContent = about.principal_message || about.principalMessage;
    var gbEl = document.getElementById('generalBlockDesc');
    if (gbEl && (about.general_block || about.generalBlock)) gbEl.textContent = about.general_block || about.generalBlock;
    var tbEl = document.getElementById('technicalBlockDesc');
    if (tbEl && (about.technical_block || about.technicalBlock)) tbEl.textContent = about.technical_block || about.technicalBlock;
    var ppEl = document.getElementById('principalPhoto');
    if (ppEl && (about.principal_photo || about.principalPhoto)) ppEl.src = about.principal_photo || about.principalPhoto;
    // about.html stats
    var map = { aboutStatStudents: stats.students, aboutStatTeachers: (Number(stats.teachers||0) + Number(stats.staff||0)) || stats.teachers, aboutStatGraduates: stats.graduates, aboutStatYears: stats.years };
    Object.keys(map).forEach(function(id){ var el=document.getElementById(id); if(el && map[id] !== undefined && map[id] !== null && map[id] !== '') el.textContent = String(map[id]); });
  }); },

  renderStats() { return DataStore.get('STATS').then(function (stats) {
    stats = stats || {};
    var sEl = document.getElementById('statStudents');
    if (sEl) { sEl.dataset.target = stats.students || 245; sEl.textContent = '0'; }
    var tEl = document.getElementById('statTeachers');
    if (tEl) { tEl.dataset.target = stats.teachers || 36; tEl.textContent = '0'; }
    var gEl = document.getElementById('statGraduates');
    if (gEl) { gEl.dataset.target = stats.graduates || 15000; gEl.textContent = '0'; }
    var yEl = document.getElementById('statYears');
    if (yEl) { yEl.dataset.target = stats.years || 66; yEl.textContent = '0'; }
    this.startCounters();
  }.bind(this)); },

  startCounters() {
    if (this.countersStarted) return;
    this.countersStarted = true;
    var prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || !('IntersectionObserver' in window)) {
      this.animateCounters();
      return;
    }
    var self = this;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          self.animateCounters();
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.5 });
    var grid = document.getElementById('statsGrid');
    if (grid) io.observe(grid);
  },

  animateCounters() {
    document.querySelectorAll('.stat-number[data-target]').forEach(function (el) {
      var target = parseInt(el.dataset.target) || 0;
      if (target === 0) { el.textContent = '0'; return; }
      var duration = 1500;
      var start = performance.now();
      function step(now) {
        var progress = Math.min(1, (now - start) / duration);
        var eased = 1 - Math.pow(1 - progress, 3);
        var current = Math.round(eased * target);
        el.textContent = current;
        if (progress < 1) requestAnimationFrame(step);
        else el.textContent = target;
      }
      requestAnimationFrame(step);
    });
  },

  async renderNotices() {
    await this.renderActivities();
  },

  activityAlbums() {
    var seeded = typeof galleryData !== 'undefined' ? galleryData : [];
    function seededCat(cat) {
      return seeded.filter(function (g) { return g.category === cat; })
        .map(function (g) { return { src: g.src, caption: g.caption || '' }; });
    }
    function hero(file, caption) {
      return { src: 'assets/images/Hero%20session/' + file, caption: caption };
    }
    return [
      { key: 'friday', label: 'Friday Programs', icon: 'fas fa-calendar-day',
        desc: 'Weekly Friday assemblies, cultural programs, dance and school gatherings.',
        uploadCategory: 'friday',
        photos: [
          hero('6.Assembly2.webp', 'Friday Morning Assembly'),
          hero('3.cultural%20program.webp', 'Cultural Program'),
          hero('4.Dance.webp', 'Student Dance Performance'),
          hero('11.received_1291402895769120.webp', 'School Program'),
          hero('12.received_1779110516064862.webp', 'School Program')
        ] },
      { key: 'lab', label: 'Lab Works', icon: 'fas fa-flask',
        desc: 'Computer lab sessions, smartboard learning and technical block activities.',
        uploadCategory: 'lab', photos: seededCat('lab') },
      { key: 'interhouse', label: 'Inter-house Competitions', icon: 'fas fa-trophy',
        desc: 'Inter-house sports, quiz, speech, dance and drawing competitions.',
        uploadCategory: 'interhouse',
        photos: [
          hero('4.Dance.webp', 'Dance Performance Highlights'),
          hero('3.cultural%20program.webp', 'Cultural Competition Highlights'),
          hero('9.IMG20250902140059.webp', 'Outdoor School Activities')
        ] },
      { key: 'articles', label: 'Student Articles', icon: 'fas fa-newspaper',
        desc: 'Essays, reports and articles written by our students.',
        uploadCategory: 'articles', photos: [] },
      { key: 'drawings', label: 'Student Drawings', icon: 'fas fa-palette',
        desc: 'Drawings, paintings and artwork created by students.',
        uploadCategory: 'drawings', photos: [] },
      { key: 'poems', label: 'Poems & Stories', icon: 'fas fa-book-open',
        desc: 'Original poems, stories and creative writing by students.',
        uploadCategory: 'poems', photos: [] },
      { key: 'graduation', label: 'Farewell & Graduation', icon: 'fas fa-user-graduate',
        desc: 'SEE and SLC farewell programs honoring our graduates.',
        uploadCategory: 'graduation', photos: seededCat('graduation') },
      { key: 'trip', label: 'School Trips', icon: 'fas fa-bus',
        desc: 'Educational tours and excursions beyond the classroom.',
        uploadCategory: 'trip', photos: seededCat('trip') },
      { key: 'events', label: 'More Activities', icon: 'fas fa-images',
        desc: 'Classroom, campus and community activities from across the school.',
        uploadCategory: 'events', photos: seededCat('events') }
    ];
  },

  async renderActivities() {
    var root = document.getElementById('activitiesBoard');
    if (!root) return;
    var gallery = [], events = [], works = [];
    try { gallery = await DataStore.get('GALLERY') || []; } catch (e) {}
    try { events = await DataStore.get('EVENTS') || []; } catch (e) {}
    try { works = await DataStore.get('STUDENT_WORKS') || []; } catch (e) {}
    var byCat = {};
    function pushCat(cat, photo) {
      if (!photo.src) return;
      if (!byCat[cat]) byCat[cat] = [];
      byCat[cat].push(photo);
    }
    (Array.isArray(gallery) ? gallery : []).forEach(function (g) {
      pushCat(g.category || '', { src: g.src || g.image_url || '', caption: g.caption || '' });
    });
    (Array.isArray(events) ? events : []).forEach(function (e) {
      if (!e.image_url) return;
      var text = (e.title || '') + ' ' + (e.description || '');
      var cat = /friday|assembly/i.test(text) ? 'friday'
        : /inter.?house|competition|sports|quiz/i.test(text) ? 'interhouse'
        : /lab|computer/i.test(text) ? 'lab'
        : /article|essay/i.test(text) ? 'articles'
        : /drawing|art|paint/i.test(text) ? 'drawings'
        : /poem|story/i.test(text) ? 'poems' : 'events';
      pushCat(cat, { src: e.image_url, caption: e.title || 'School Activity' });
    });
    var albums = this.activityAlbums();
    albums.forEach(function (a) {
      a.photos = a.photos.concat(byCat[a.uploadCategory] || []);
      var seen = {};
      a.photos = a.photos.filter(function (p) {
        if (!p.src || seen[p.src]) return false;
        seen[p.src] = true;
        return true;
      });
      a.works = (Array.isArray(works) ? works : []).filter(function (w) {
        return (w.category || 'articles') === a.uploadCategory && (w.title || w.body);
      });
    });
    this._activityAlbums = albums;
    if (!albums.some(function (a) { return a.key === this._activityTab; }.bind(this))) {
      this._activityTab = 'friday';
    }
    this.renderActivitiesView();
    if (!root._actBound) {
      root._actBound = true;
      root.addEventListener('click', function (e) {
        var tab = e.target.closest('[data-act-tab]');
        if (tab) {
          App._activityTab = tab.dataset.actTab;
          App.renderActivitiesView();
          return;
        }
        var album = (App._activityAlbums || []).find(function (a) { return a.key === App._activityTab; });
        if (!album) return;
        var workBtn = e.target.closest('[data-act-work]');
        if (workBtn) {
          App.openWorkModal(parseInt(workBtn.dataset.actWork, 10) || 0);
          return;
        }
        var card = e.target.closest('[data-act-index]');
        if (!card || !album.photos.length) return;
        var idx = parseInt(card.dataset.actIndex, 10) || 0;
        var photo = album.photos[idx];
        if (!photo) return;
        window._galleryImages = album.photos;
        openLightbox(photo.src, photo.caption, idx);
      });
    }
  },

  renderActivitiesView() {
    var root = document.getElementById('activitiesBoard');
    var albums = this._activityAlbums || [];
    if (!root || !albums.length) return;
    var album = albums.find(function (a) { return a.key === App._activityTab; }) || albums[0];
    var photos = album.photos || [];
    var works = album.works || [];
    var total = photos.length + works.length;
    var tabs = albums.map(function (a) {
      var active = a.key === album.key;
      var count = (a.photos || []).length + (a.works || []).length;
      return '<button type="button" class="act-tab' + (active ? ' active' : '') + '" role="tab" data-act-tab="' + a.key + '" aria-selected="' + active + '">' +
        '<i class="' + a.icon + '"></i><span>' + App.escapeHtml(a.label) + '</span><span class="act-tab-count">' + count + '</span></button>';
    }).join('');
    var worksHtml = works.length ? '<div class="act-works">' + works.map(function (w, i) {
      var byline = [w.author, w.grade].filter(Boolean).join(' · ');
      return '<button type="button" class="act-work-card" data-act-work="' + i + '">' +
        '<span class="act-work-tag">' + App.escapeHtml(album.label) + '</span>' +
        '<h4>' + App.escapeHtml(w.title || 'Untitled') + '</h4>' +
        (byline ? '<p class="act-work-byline">' + App.escapeHtml(byline) + '</p>' : '') +
        '<p class="act-work-excerpt">' + App.escapeHtml((w.body || '').slice(0, 200)) + '</p>' +
        '<span class="act-work-read">Read full text <i class="fas fa-arrow-right"></i></span>' +
        '</button>';
    }).join('') + '</div>' : '';
    var photosHtml = photos.length ? '<div class="act-grid">' + photos.map(function (p, i) {
      return '<button type="button" class="act-card" data-act-index="' + i + '" aria-label="View ' + App.escapeHtml(p.caption || album.label) + '">' +
        '<img src="' + App.escapeHtml(p.src) + '" alt="' + App.escapeHtml(p.caption || album.label) + '" loading="lazy">' +
        (p.caption ? '<span class="act-caption">' + App.escapeHtml(p.caption) + '</span>' : '') +
        '</button>';
    }).join('') + '</div>' : '';
    var body = worksHtml + photosHtml;
    if (!total) {
      body = '<div class="act-empty"><i class="' + album.icon + '"></i><h4>No ' + App.escapeHtml(album.label.toLowerCase()) + ' published yet</h4>' +
        '<p>' + App.escapeHtml(album.desc) + '</p>' +
        '<p class="act-empty-hint">Add photos or student writing in <strong>Admin → Activities &amp; Program</strong> and choose the <strong>' + App.escapeHtml(album.label) + '</strong> category.</p></div>';
    } else if (['interhouse', 'articles', 'drawings', 'poems'].indexOf(album.key) > -1) {
      body += '<p class="act-upload-hint"><i class="fas fa-circle-info"></i> More photos or student writing? Add them in <strong>Admin → Activities &amp; Program</strong> using the <strong>' + App.escapeHtml(album.label) + '</strong> category.</p>';
    }
    root.innerHTML = '<div class="act-tabs" role="tablist" aria-label="School activity categories">' + tabs + '</div>' +
      '<div class="act-panel" role="tabpanel">' +
        '<div class="act-intro"><i class="' + album.icon + '"></i><div><h3>' + App.escapeHtml(album.label) + '</h3><p>' + App.escapeHtml(album.desc) + '</p></div>' +
        '<span class="act-count">' + total + (total === 1 ? ' item' : ' items') + '</span></div>' +
        body +
      '</div>';
  },

  openWorkModal(index) {
    var album = (this._activityAlbums || []).find(function (a) { return a.key === App._activityTab; });
    var w = album && album.works && album.works[index];
    var modal = document.getElementById('activityWorkModal');
    if (!w || !modal) return;
    var byline = [w.author, w.grade].filter(Boolean).join(' · ');
    document.getElementById('wmCategory').textContent = album.label;
    document.getElementById('wmTitle').textContent = w.title || 'Untitled';
    document.getElementById('wmByline').textContent = byline || ('Published in ' + album.label);
    document.getElementById('wmBody').textContent = w.body || '';
    var img = document.getElementById('wmImage');
    if (w.image_url) { img.src = decodeURIComponent(w.image_url); img.alt = w.title || ''; img.hidden = false; }
    else { img.removeAttribute('src'); img.hidden = true; }
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  },

  closeWorkModal() {
    var modal = document.getElementById('activityWorkModal');
    if (modal) modal.hidden = true;
    document.body.style.overflow = '';
  },

  escapeHtml(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },

  calendarTypeClass(activity) {
    if (/vacation|holiday/i.test(activity)) return 'cal-holiday';
    if (/exam|test|terminal|pre-board|examination/i.test(activity)) return 'cal-exam';
    if (/meeting|staff/i.test(activity)) return 'cal-meeting';
    if (/sports|athletics|shield/i.test(activity)) return 'cal-sports';
    if (/competition|contest|speech|quiz|dance|spelling|race|drawing|handwriting|essay|debate/i.test(activity)) return 'cal-competition';
    if (/celebration|felicitation|prize|assembly|school.?day|result|closing|farewell|graduation/i.test(activity)) return 'cal-celebration';
    if (/tour|trip|visit/i.test(activity)) return 'cal-tour';
    if (/admission|registration|record|iemis|audit/i.test(activity)) return 'cal-admin';
    return 'cal-regular';
  },

  calendarTypeMeta(tc) {
    var labels = {
      'cal-holiday': { abbr: 'HL', icon: '🏖', label: 'Holiday', cls: 'cal-badge-holiday' },
      'cal-exam': { abbr: 'EX', icon: '📝', label: 'Exam', cls: 'cal-badge-exam' },
      'cal-meeting': { abbr: 'MT', icon: '📋', label: 'Meeting', cls: 'cal-badge-meeting' },
      'cal-competition': { abbr: 'EV', icon: '🏆', label: 'Event', cls: 'cal-badge-competition' },
      'cal-celebration': { abbr: 'CL', icon: '🎉', label: 'Celebration', cls: 'cal-badge-celebration' },
      'cal-sports': { abbr: 'SP', icon: '⚽', label: 'Sports', cls: 'cal-badge-sports' },
      'cal-tour': { abbr: 'TR', icon: '🚌', label: 'Tour', cls: 'cal-badge-tour' },
      'cal-admin': { abbr: 'AD', icon: '📁', label: 'Admin', cls: 'cal-badge-admin' },
      'cal-regular': { abbr: '', icon: '', label: 'Program', cls: '' }
    };
    return labels[tc] || labels['cal-regular'];
  },

  ordinalBsDay(n) {
    var sfx = 'th';
    if (n % 10 === 1 && n % 100 !== 11) sfx = 'st';
    else if (n % 10 === 2 && n % 100 !== 12) sfx = 'nd';
    else if (n % 10 === 3 && n % 100 !== 13) sfx = 'rd';
    return n + sfx;
  },

  formatAdDate(date) {
    var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return date.getUTCDate() + ' ' + months[date.getUTCMonth()] + ' ' + date.getUTCFullYear();
  },

  renderTeachers() { return DataStore.get('TEACHERS').then(function (teachers) {
    teachers = Array.isArray(teachers) ? teachers : [];
    if (!teachers.length) teachers = typeof teacherData !== 'undefined' ? teacherData : [];
    var container = document.getElementById('teachersGrid');
    if (!container) return;
    function esc(v){ return String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
    var cards = teachers.map(function (t) {
      var photo = t.photo_url || t.photo || '';
      var name = t.name || t.full_name || '';
      var subject = t.subject || t.appointed_subject || '';
      var qualification = t.qualification || '';
      var placeholder = getPlaceholderImage(name || 'T');
      var safePhoto = (photo || placeholder).replace(/"/g,'&quot;');
      return '<div class="teacher-card"><img src="' + safePhoto + '" alt="' + esc(name) + '" loading="lazy" onerror="this.onerror=null;this.src=\'' + placeholder + '\'"><div class="tinfo"><h4>' + esc(name) + '</h4>' + (subject ? '<span class="tsubject">' + esc(subject) + '</span>' : '') + (qualification ? '<p class="tqual">' + esc(qualification) + '</p>' : '') + '</div></div>';
    }).join('');
    container.innerHTML = '<div class="teachers-track">' + cards + cards + '</div>';
    initMarqueeNav(container, 'teachers', teachers.length);
  }); },

  renderStaff() { return DataStore.get('STAFF').then(function (staff) {
    staff = Array.isArray(staff) ? staff : [];
    if (!staff.length) staff = typeof staffData !== 'undefined' ? staffData : [];
    var container = document.getElementById('staffGrid');
    if (!container) return;
    function esc(v){ return String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
    var cards = staff.map(function (s) {
      var photo = s.photo_url || s.photo || '';
      var name = s.name || s.full_name || '';
      var position = s.position || s.role || s.designation || '';
      var placeholder = getPlaceholderImage(name || 'S');
      var safePhoto = (photo || placeholder).replace(/"/g,'&quot;');
      return '<div class="staff-card"><img src="' + safePhoto + '" alt="' + esc(name) + '" loading="lazy" onerror="this.onerror=null;this.src=\'' + placeholder + '\'"><div class="sinfo"><h4>' + esc(name) + '</h4>' + (position ? '<span class="sposition">' + esc(position) + '</span>' : '') + '</div></div>';
    }).join('');
    container.innerHTML = '<div class="staff-track">' + cards + cards + '</div>';
    initMarqueeNav(container, 'staff', staff.length);
  }); },

  topCalendarType(items) {
    if (!items || !items.length) return 'cal-regular';
    if (items.some(function (x) { return x.type === 'cal-holiday'; })) return 'cal-holiday';
    var rank = ['cal-exam','cal-meeting','cal-competition','cal-celebration','cal-sports','cal-tour','cal-admin','cal-regular'];
    for (var r = 0; r < rank.length; r++) {
      if (items.some(function (x) { return x.type === rank[r]; })) return rank[r];
    }
    return 'cal-regular';
  },

  parsePlanDate(dateStr, daysInMonth, grid) {
    var s = String(dateStr || '').trim();
    if (!s || s === '-' || /as per/i.test(s)) return null;
    if (/last/i.test(s)) {
      var dowMap = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
      var dows = (s.match(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/gi) || []).map(function (x) { return dowMap[x.toLowerCase()]; });
      if (!dows.length) dows = [3, 4];
      var lastDays = [];
      dows.forEach(function (dow) {
        for (var w = grid.length - 1; w >= 0; w--) {
          for (var d = grid[w].length - 1; d >= 0; d--) {
            if (grid[w][d].bs && grid[w][d].dow === dow) {
              if (grid[w][d].bs >= 1 && grid[w][d].bs <= daysInMonth) lastDays.push(grid[w][d].bs);
              return;
            }
          }
        }
      });
      return lastDays.length ? { days: lastDays, display: s } : null;
    }
    var nums = s.match(/(\d+)/g);
    if (!nums || !nums.length) return null;
    var start = parseInt(nums[0], 10);
    if (/from|within/i.test(s)) return start >= 1 && start <= daysInMonth ? { days: [start], display: s } : null;
    var end = parseInt(nums[1] || nums[0], 10);
    var days = [];
    for (var d = start; d <= Math.min(end, daysInMonth); d++) days.push(d);
    return days.length ? { days: days, display: s } : null;
  },

  buildMonthCalendar(monthIdx) {
    var monthName = MONTH_ORDER[monthIdx];
    var grid = bsMonthGrid(monthIdx);
    var daysInMonth = BS_MONTH_DAYS[monthIdx];
    var planItems = ANNUAL_PLAN[monthName] || [];
    var holidays = (typeof BS_HOLIDAYS !== 'undefined' && BS_HOLIDAYS[monthName]) || [];
    var dayMap = {};
    var monthEvents = [];
    function add(day, entry) {
      if (day < 1 || day > daysInMonth) return;
      if (!dayMap[day]) dayMap[day] = [];
      dayMap[day].push(entry);
    }
    planItems.forEach(function (a) {
      var parsed = App.parsePlanDate(a.date, daysInMonth, grid);
      var tc = App.calendarTypeClass(a.activity || '');
      var item = {
        type: tc,
        title: a.activity || '',
        dateLabel: a.date || '-',
        responsible: a.responsible || '',
        remarks: a.remarks || '',
        kind: 'program',
        source: 'Annual Work Plan 2083',
        pos: ''
      };
      var days = parsed ? parsed.days : [];
      monthEvents.push(Object.assign({ startDay: days.length ? days[0] : 99 }, item));
      days.forEach(function (d, i) {
        add(d, Object.assign({}, item, {
          pos: days.length > 1 ? (i === 0 ? 'start' : (i === days.length - 1 ? 'end' : 'mid')) : ''
        }));
      });
    });
    holidays.forEach(function (h) {
      var entry = {
        type: 'cal-holiday',
        title: h.name,
        dateLabel: App.ordinalBsDay(h.day) + ' ' + monthName + ' ' + BS_YEAR,
        responsible: '',
        remarks: 'National holiday / festival',
        kind: 'holiday',
        source: '2083 Holiday Calendar',
        pos: '',
        fest: true
      };
      add(h.day, entry);
      monthEvents.push(Object.assign({ startDay: h.day }, entry));
    });
    (this._calendarEvents || []).forEach(function (e) {
      var d = e.date ? new Date(e.date) : null;
      if (!d || isNaN(d.getTime())) return;
      var bs = typeof adToBs === 'function' ? adToBs(d) : null;
      if (!bs || bs.year !== BS_YEAR || bs.month !== monthIdx + 1) return;
      var title = e.title || 'School Event';
      var entry = {
        type: App.calendarTypeClass(title + ' ' + (e.description || '')),
        title: title,
        dateLabel: App.ordinalBsDay(bs.day) + ' ' + monthName + ' ' + BS_YEAR,
        responsible: '',
        remarks: e.description || '',
        kind: 'event',
        source: 'School Event',
        pos: ''
      };
      add(bs.day, entry);
      monthEvents.push(Object.assign({ startDay: bs.day }, entry));
    });
    monthEvents.sort(function (a, b) { return a.startDay - b.startDay; });
    return { monthIdx: monthIdx, monthName: monthName, grid: grid, dayMap: dayMap, monthEvents: monthEvents, planItems: planItems, holidays: holidays };
  },

  async renderSchoolCalendar() {
    var container = document.getElementById('schoolCalendar');
    if (!container) return;
    var events = [];
    try { events = await DataStore.get('EVENTS') || []; } catch (e) {}
    this._calendarEvents = Array.isArray(events) ? events : [];
    if (this._calDay == null) {
      var today = bsDateFromAd(new Date());
      this._calMonth = today.year === BS_YEAR ? today.month : 0;
      this._calDay = today.year === BS_YEAR ? today.day : 1;
    }
    this.renderSchoolCalendarView();
  },

  renderSchoolCalendarView() {
    var container = document.getElementById('schoolCalendar');
    if (!container || typeof MONTH_ORDER === 'undefined') return;
    var self = this;
    var data = this.buildMonthCalendar(this._calMonth);
    this._calMonthData = data;
    var today = bsDateFromAd(new Date());
    var isTodayMonth = today.year === BS_YEAR && today.month === this._calMonth;
    var enDays = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    var adMonths = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    var monthOptions = MONTH_ORDER.map(function (m, i) {
      return '<option value="' + i + '"' + (i === self._calMonth ? ' selected' : '') + '>' + m + ' ' + BS_YEAR + '</option>';
    }).join('');
    var gridHtml = data.grid.map(function (week) {
      return week.map(function (c) {
        if (!c.bs) return '<span class="sc-empty" aria-hidden="true"></span>';
        var items = data.dayMap[c.bs] || [];
        var topType = App.topCalendarType(items);
        var cls = 'sc-cell ' + topType;
        if (c.dow === 0) cls += ' cal-sun';
        if (c.dow === 6) cls += ' cal-sat';
        if (isTodayMonth && c.bs === today.day) cls += ' sc-today';
        if (c.bs === self._calDay) cls += ' sc-selected';
        if (items.some(function (x) { return x.pos === 'start'; })) cls += ' cal-range-start';
        if (items.some(function (x) { return x.pos === 'end'; })) cls += ' cal-range-end';
        var meta = App.calendarTypeMeta(topType);
        var fest = items.filter(function (x) { return x.fest; }).map(function (x) { return x.title; }).join(' / ');
        var label = fest || (meta.abbr ? meta.label : '');
        var badge = label ? '<span class="cal-badge sc-badge ' + (fest ? 'cal-badge-holiday' : meta.cls) + '">' + App.escapeHtml(label) + '</span>' : '';
        var more = items.length > 1 ? '<span class="sc-more" aria-hidden="true">+' + (items.length - 1) + '</span>' : '';
        var aria = App.ordinalBsDay(c.bs) + ' ' + data.monthName + ' ' + BS_YEAR + ', ' + (items.length ? items.map(function (x) { return x.title; }).join('; ') : 'no scheduled programs');
        return '<button type="button" class="' + cls + '" data-sc-day="' + c.bs + '" aria-pressed="' + (c.bs === self._calDay ? 'true' : 'false') + '" aria-label="' + App.escapeHtml(aria) + '">' +
          '<span class="sc-bs">' + c.bs + '</span><span class="sc-ad">' + c.ad.split('/')[0] + ' ' + adMonths[parseInt(c.ad.split('/')[1], 10) - 1] + '</span>' + badge + more + '</button>';
      }).join('');
    }).join('');
    container.innerHTML =
      '<div class="sc-toolbar">' +
        '<div class="sc-month-nav"><button type="button" class="sc-nav-btn" data-cal-nav="-1" aria-label="Previous month"><i class="fas fa-chevron-left"></i></button>' +
        '<select id="scMonthSelect" class="sc-month-select" aria-label="Choose Nepali month">' + monthOptions + '</select>' +
        '<button type="button" class="sc-nav-btn" data-cal-nav="1" aria-label="Next month"><i class="fas fa-chevron-right"></i></button></div>' +
        '<button type="button" class="sc-today-btn" data-cal-today><i class="fas fa-calendar-day"></i> Today</button>' +
      '</div>' +
      '<div class="sc-layout">' +
        '<div class="sc-calendar">' +
          '<div class="sc-dows">' + enDays.map(function (d) { return '<span class="sc-dow">' + d + '</span>'; }).join('') + '</div>' +
          '<div class="sc-grid">' + gridHtml + '</div>' +
          '<div class="cal-legend"><span><span class="leg-dot leg-holiday"></span>Holiday</span><span><span class="leg-dot leg-exam"></span>Exam</span><span><span class="leg-dot leg-meeting"></span>Meeting</span><span><span class="leg-dot leg-competition"></span>Event</span><span><span class="leg-dot leg-celebration"></span>Celebration</span><span><span class="leg-dot leg-sports"></span>Sports</span></div>' +
        '</div>' +
        '<aside class="sc-detail" id="scDayDetails" aria-live="polite"></aside>' +
      '</div>' +
      '<div class="sc-programs" id="scMonthPrograms"></div>';
    this.renderCalendarDayDetails();
    this.renderCalendarMonthPrograms();
    if (!container._scBound) {
      container._scBound = true;
      container.addEventListener('click', function (e) {
        var nav = e.target.closest('[data-cal-nav]');
        if (nav) { App.changeCalendarMonth(parseInt(nav.dataset.calNav, 10)); return; }
        if (e.target.closest('[data-cal-today]')) { App.goToCalendarToday(); return; }
        var dayBtn = e.target.closest('[data-sc-day]');
        if (dayBtn) {
          var fromPrograms = !!dayBtn.closest('#scMonthPrograms');
          App.openCalendarDay(App._calMonth, parseInt(dayBtn.dataset.scDay, 10), false);
          if (fromPrograms) App.scrollToCalendarDetails();
        }
      });
      container.addEventListener('change', function (e) {
        if (e.target.id === 'scMonthSelect') {
          App._calMonth = parseInt(e.target.value, 10) || 0;
          App._calDay = 1;
          App.renderSchoolCalendarView();
        }
      });
    }
  },

  changeCalendarMonth(dir) {
    this._calMonth = (this._calMonth + dir + 12) % 12;
    this._calDay = Math.min(this._calDay || 1, BS_MONTH_DAYS[this._calMonth]);
    this.renderSchoolCalendarView();
  },

  goToCalendarToday() {
    var today = bsDateFromAd(new Date());
    this._calMonth = today.year === BS_YEAR ? today.month : 0;
    this._calDay = today.year === BS_YEAR ? today.day : 1;
    this.renderSchoolCalendarView();
  },

  openCalendarDay(monthIdx, day, scroll) {
    var month = Math.max(0, Math.min(11, parseInt(monthIdx, 10) || 0));
    this._calMonth = month;
    this._calDay = Math.max(1, Math.min(BS_MONTH_DAYS[month], parseInt(day, 10) || 1));
    if (!this._calendarEvents) this._calendarEvents = [];
    this.renderSchoolCalendarView();
    if (scroll) this.scrollToSection('calendar');
  },

  scrollToCalendarDetails() {
    var el = document.getElementById('scDayDetails');
    if (!el) return;
    var header = document.getElementById('header');
    var offset = (header ? header.offsetHeight : 72) + 16;
    window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - offset), behavior: 'smooth' });
  },

  renderCalendarDayDetails() {
    var el = document.getElementById('scDayDetails');
    var data = this._calMonthData;
    if (!el || !data) return;
    var day = this._calDay;
    var items = data.dayMap[day] || [];
    var ad = typeof bsToAd === 'function' ? bsToAd({ year: BS_YEAR, month: data.monthIdx + 1, day: day }) : null;
    var today = bsDateFromAd(new Date());
    var isToday = today.year === BS_YEAR && today.month === data.monthIdx && today.day === day;
    var html = '<div class="sc-detail-head"><div>' +
      '<span class="sc-kicker">' + (isToday ? 'Today · ' : '') + 'Selected Date</span>' +
      '<h3>' + App.ordinalBsDay(day) + ' ' + data.monthName + ' ' + BS_YEAR + '</h3>' +
      '<p class="sc-ad-full">' + (ad ? App.escapeHtml(App.formatAdDate(ad) + ' · ' + BS_WEEKDAYS[ad.getUTCDay()]) : '') + '</p></div>' +
      '<span class="sc-count">' + items.length + (items.length === 1 ? ' item' : ' items') + '</span></div>';
    if (!items.length) {
      html += '<p class="sc-empty-day">No school programs, exams or holidays are scheduled for this day.</p>';
    } else {
      html += '<div class="sc-detail-list">' + items.map(function (it) {
        var meta = App.calendarTypeMeta(it.type);
        return '<article class="sc-detail-item ' + it.type + '">' +
          '<div class="sc-detail-top"><span class="cal-badge ' + meta.cls + '">' + (meta.icon ? meta.icon + ' ' : '') + App.escapeHtml(meta.label) + '</span>' +
          '<span class="sc-date-label">' + App.escapeHtml(it.dateLabel) + '</span></div>' +
          '<h4>' + App.escapeHtml(it.title) + '</h4>' +
          (it.responsible ? '<p class="sc-resp"><strong>Responsible:</strong> ' + App.escapeHtml(it.responsible) + '</p>' : '') +
          (it.remarks ? '<p class="sc-remarks">' + App.escapeHtml(it.remarks) + '</p>' : '') +
          '<span class="sc-source">' + App.escapeHtml(it.source) + '</span></article>';
      }).join('') + '</div>';
    }
    el.innerHTML = html;
  },

  renderCalendarMonthPrograms() {
    var el = document.getElementById('scMonthPrograms');
    var data = this._calMonthData;
    if (!el || !data) return;
    var html = '<div class="sc-programs-head"><h3>' + data.monthName + ' ' + BS_YEAR + ' — School Programs</h3><span>' + data.monthEvents.length + ' scheduled</span></div>';
    if (!data.monthEvents.length) {
      html += '<p class="sc-empty-day">No programs listed for this month.</p>';
    } else {
      html += '<div class="sc-program-list">' + data.monthEvents.map(function (it) {
        var meta = App.calendarTypeMeta(it.type);
        var dateBtn = it.startDay <= BS_MONTH_DAYS[data.monthIdx]
          ? '<button type="button" class="sc-program-date" data-sc-day="' + it.startDay + '" title="View ' + App.escapeHtml(App.ordinalBsDay(it.startDay) + ' ' + data.monthName) + '">' + App.escapeHtml(it.dateLabel) + '</button>'
          : '<span class="sc-program-date">' + App.escapeHtml(it.dateLabel) + '</span>';
        var metaText = [meta.label, it.responsible ? 'Responsible: ' + it.responsible : '', it.remarks].filter(Boolean).join(' · ');
        return '<div class="sc-program-row ' + it.type + '">' + dateBtn +
          '<div class="sc-program-body"><h4>' + App.escapeHtml(it.title) + '</h4>' +
          '<p class="sc-program-meta">' + App.escapeHtml(metaText) + '</p></div></div>';
      }).join('') + '</div>';
    }
    el.innerHTML = html;
  },

  renderTestimonials() { return DataStore.get('TESTIMONIALS').then(function (testimonials) {
    testimonials = testimonials || [];
    if (!testimonials.length) {
      try {
        var local = JSON.parse(localStorage.getItem('sss_testimonials') || '[]');
        if (Array.isArray(local) && local.length) testimonials = local;
      } catch (e) {}
    }
    var container = document.getElementById('testimonialsSlider');
    if (!container) return;
    function card(t) {
      var photo = t.photo_url || t.photo || '';
      var placeholder = getPlaceholderImage(t.name || 'T');
      return '<div class="testimonial-card"><div class="quote-mark">\u201c</div><blockquote>' + (t.quote || '') + '</blockquote><div class="tauthor"><img src="' + (photo || placeholder) + '" alt="' + (t.name || '') + '" onerror="this.onerror=null;this.src=\'' + placeholder + '\'"><strong>' + (t.name || '') + '</strong><span>' + (t.role || '') + '</span></div></div>';
    }
    if (testimonials.length) {
      container.innerHTML = '<div class="testimonials-track">' + testimonials.map(card).join('') + testimonials.map(card).join('') + '</div>';
      var track = container.querySelector('.testimonials-track');
      if (track) {
        track.addEventListener('mouseenter', function () { track.style.animationPlayState = 'paused'; });
        track.addEventListener('mouseleave', function () { track.style.animationPlayState = 'running'; });
      }
    }
  }); },

  renderFooter() {
    var settings = this._settings || {};
    var flEl = document.getElementById('footerLogo');
    if (flEl) flEl.src = settings.logo || 'assets/images/School circular logo.webp';
    var fnEl = document.getElementById('footerSchoolName');
    if (fnEl) fnEl.textContent = settings.schoolName || 'Shree Saraswati Secondary School';
    var ftEl = document.getElementById('footerTagline');
    if (ftEl) ftEl.textContent = settings.tagline || '\u0936\u093f\u0915\u094d\u0937\u093e \u0928\u0948 \u0938\u0936\u0915\u094d\u0924\u093f\u0915\u0930\u0923';
    var faEl = document.getElementById('footerAddress');
    if (faEl) faEl.textContent = settings.address || 'Satyawati-6, Gulmi';
    var fpEl = document.getElementById('footerPhone');
    if (fpEl) {
      var phone = String(settings.phone || '+977-9857064140');
      var telHref = phone.replace(/[^\d+]/g, '');
      fpEl.innerHTML = '<a href="tel:' + telHref.replace(/"/g, '') + '">' + phone.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</a>';
    }
    var feEl = document.getElementById('footerEmail');
    if (feEl) {
      var email = String(settings.email || 'saraswatischool60@gmail.com');
      feEl.innerHTML = '<a href="mailto:' + email.replace(/"/g, '&quot;').replace(/</g, '&lt;') + '">' + email.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</a>';
    }
  },

  renderContact() {
    var settings = this._settings || {};
    var addr = document.getElementById('contactAddress');
    if (addr) addr.textContent = settings.address || 'Satyawati Rural Municipality-6, Johang, Gulmi, Nepal';
    var phoneEl = document.getElementById('contactPhone');
    if (phoneEl) {
      var phone = String(settings.phone || '+977-9857064140');
      phoneEl.innerHTML = '<a href="tel:' + phone.replace(/[^\d+]/g, '').replace(/"/g, '') + '">' + App.escapeHtml(phone) + '</a>';
    }
    var emailEl = document.getElementById('contactEmail');
    if (emailEl) {
      var email = String(settings.email || 'saraswatischool60@gmail.com');
      emailEl.innerHTML = '<a href="mailto:' + email.replace(/"/g, '&quot;').replace(/</g, '&lt;') + '">' + App.escapeHtml(email) + '</a>';
    }
  },

  async renderHeroSlides() {
    const slides = await DataStore.get('SLIDES') || [];
    const container = document.getElementById('heroSlides');
    if (!container) return;
    if (slides.length === 0) return;
    container.innerHTML = slides
      .sort((a, b) => (a.sort_order || a.order || 0) - (b.sort_order || b.order || 0))
      .map((s, i) => '<img src="' + (s.image_url || s.image || '') + '" alt="' + (s.title || 'Slide ' + (i+1)) + '" class="hero-slide' + (i === 0 ? ' active' : '') + '" loading="' + (i === 0 ? 'eager' : 'lazy') + '"' + (i === 0 ? ' fetchpriority="high"' : '') + '>')
      .join('');
    this.currentSlide = 0;
    if (this._parallaxInterval) { clearInterval(this._parallaxInterval); this._parallaxInterval = null; }
    const hero = document.querySelector('.hero');
    if (hero && slides.length > 1) {
      this._parallaxInterval = setInterval(() => this.cycleHeroSlides(slides.length), 5000);
      hero.addEventListener('mouseenter', () => { clearInterval(this._parallaxInterval); this._parallaxInterval = null; });
      hero.addEventListener('mouseleave', () => { if (!this._parallaxInterval) this._parallaxInterval = setInterval(() => this.cycleHeroSlides(slides.length), 5000); });
    }
  },

  cycleHeroSlides(length) {
    const slides = document.querySelectorAll('#heroSlides .hero-slide');
    if (!slides.length) return;
    slides[this.currentSlide].classList.remove('active');
    this.currentSlide = (this.currentSlide + 1) % length;
    slides[this.currentSlide].classList.add('active');
  },

  renderAdmission() {
    return DataStore.get('SETTINGS').then(function (settings) {
      var form = document.getElementById('admissionForm');
      if (!form) return;
      if (settings && settings.admissionEnabled === false) {
        form.style.display = 'none';
        var msg = document.createElement('div');
        msg.className = 'admission-disabled';
        msg.innerHTML = '<p>Admissions are currently closed. Please check back later.</p>';
        form.parentNode.insertBefore(msg, form);
      }
    });
  },

  scrollToSection(id, updateHash, instant) {
    var target = document.getElementById(id);
    if (!target || target.style.display === 'none') return false;
    var header = document.getElementById('header');
    var offset = (header ? header.offsetHeight : 72) + 8;
    var top = target.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo({ top: Math.max(0, top), behavior: instant ? 'auto' : 'smooth' });
    if (updateHash && location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
    return true;
  },

  ensureSectionRendered(id) {
    var map = {
      about: 'renderAbout', stats: 'renderStats', notices: 'renderNotices',
      teachers: 'renderTeachers', staff: 'renderStaff',
      calendar: 'renderSchoolCalendar',
      testimonials: 'renderTestimonials', admission: 'renderAdmission', contact: 'renderContact'
    };
    var fn = map[id];
    if (!fn || this._loaded[id]) return;
    this._loaded[id] = true;
    try {
      var res = this[fn]();
      if (res && typeof res.catch === 'function') res.catch(function (e) { console.error('Error loading ' + fn, e); });
    } catch (e) { console.error('Error loading ' + fn, e); }
  },

  setupNavigation() {
    var self = this;
    var navEl = document.getElementById('navMenu');
    var menuToggle = document.getElementById('menuToggle');
    function closeMenu() {
      if (!navEl) return;
      navEl.classList.remove('open');
      if (menuToggle) menuToggle.setAttribute('aria-expanded', 'false');
    }
    function setActiveNav(hash) {
      document.querySelectorAll('.nav-link').forEach(function (l) {
        l.classList.toggle('active', l.getAttribute('href') === hash);
      });
    }
    document.addEventListener('click', function (e) {
      var anchor = e.target.closest('a[href^="#"]');
      if (!anchor) return;
      var hash = anchor.getAttribute('href');
      if (!hash || hash === '#') return;
      var id = hash.slice(1);
      if (!document.getElementById(id)) return;
      e.preventDefault();
      self.ensureSectionRendered(id);
      self.scrollToSection(id, true);
      setActiveNav(hash);
      closeMenu();
    });
    if (menuToggle) menuToggle.addEventListener('click', function () {
      if (!navEl) return;
      var open = navEl.classList.toggle('open');
      menuToggle.setAttribute('aria-expanded', String(open));
    });
    if (navEl) navEl.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });
    document.addEventListener('click', function (e) {
      if (navEl && navEl.classList.contains('open') && !e.target.closest('.header-container')) closeMenu();
    });
    function handleHash(initial) {
      var hash = location.hash;
      if (!hash || hash === '#' || hash.length < 2) return;
      var id = hash.slice(1);
      var target = document.getElementById(id);
      if (!target || target.style.display === 'none') return;
      self.ensureSectionRendered(id);
      setTimeout(function () { self.scrollToSection(id, false, !!initial); }, initial ? 0 : 60);
      setActiveNav(hash);
    }
    window.addEventListener('hashchange', function () { handleHash(false); });
    this._handleHash = handleHash;
    var spyIds = ['home','about','stats','notices','teachers','staff','calendar','testimonials','admission','contact'];
    var spyNav = { stats: '#home', notices: '#home', staff: '#teachers', testimonials: '#calendar' };
    var ticking = false;
    window.addEventListener('scroll', function () {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () {
        var offset = (document.getElementById('header') || {}).offsetHeight || 72;
        var current = 'home';
        for (var i = 0; i < spyIds.length; i++) {
          var s = document.getElementById(spyIds[i]);
          if (s && s.style.display !== 'none' && s.getBoundingClientRect().top <= offset + 40) current = spyIds[i];
        }
        setActiveNav(spyNav[current] || '#' + current);
        ticking = false;
      });
    }, { passive: true });
  },

  setupAdmissionForm() {
    var form = document.getElementById('admissionForm');
    if (!form) return;
    var MAX_PHOTO_BYTES = 500 * 1024;
    var fileToDataUrl = function (file) { return new Promise(function (resolve, reject) { var reader = new FileReader(); reader.onload = function () { resolve(reader.result); }; reader.onerror = reject; reader.readAsDataURL(file); }); };
    var statusEl = form.querySelector('.admission-status');
    if (!statusEl) {
      statusEl = document.createElement('div');
      statusEl.className = 'admission-status';
      form.appendChild(statusEl);
    }
    var showStatus = function (message, isError) {
      statusEl.textContent = message;
      statusEl.style.display = 'block';
      statusEl.style.background = isError ? '#fdecea' : '#eaf7ee';
      statusEl.style.color = isError ? '#a33' : '#1f7a3d';
      statusEl.style.border = '1px solid ' + (isError ? '#f0c2bd' : '#bfe6cb');
      statusEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    var clearFieldError = function (el) {
      var group = el.closest('.form-group');
      if (group) { group.classList.remove('error'); group.classList.remove('success'); }
    };
    var showFieldError = function (el, msg) {
      var group = el.closest('.form-group');
      if (!group) return;
      group.classList.add('error');
      group.classList.remove('success');
      var errEl = group.querySelector('.field-error');
      if (errEl && msg) errEl.textContent = msg;
    };
    var showFieldSuccess = function (el) {
      var group = el.closest('.form-group');
      if (group) { group.classList.remove('error'); group.classList.add('success'); }
    };
    var validateField = function (el) {
      clearFieldError(el);
      if (!el.hasAttribute('required') && !el.value.trim()) return true;
      if (el.hasAttribute('required') && !el.value.trim()) { showFieldError(el, 'This field is required'); return false; }
      if (el.type === 'tel' && el.value.trim() && !/^[\d\+\-\s\(\)]{7,15}$/.test(el.value.trim())) { showFieldError(el, 'Enter a valid phone number'); return false; }
      if (el.type === 'email' && el.value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(el.value.trim())) { showFieldError(el, 'Enter a valid email address'); return false; }
      if (el.name === 'studentName' && el.value.trim().length < 2) { showFieldError(el, 'Name must be at least 2 characters'); return false; }
      showFieldSuccess(el);
      return true;
    };

    function goToStep(step) {
      document.querySelectorAll('.form-step').forEach(function(el) { el.classList.remove('active'); });
      document.querySelectorAll('.step-dot').forEach(function(el) { el.classList.remove('active'); });
      document.querySelectorAll('.step-label').forEach(function(el) { el.classList.remove('active'); });
      var panel = document.querySelector('.form-step[data-step="' + step + '"]');
      if (panel) panel.classList.add('active');
      var dot = document.querySelector('.step-dot[data-step="' + step + '"]');
      if (dot) dot.classList.add('active');
      var label = document.querySelector('.step-label[data-step="' + step + '"]');
      if (label) label.classList.add('active');
      statusEl.style.display = 'none';
      window.scrollTo({ top: form.offsetTop - 80, behavior: 'smooth' });
    }

    form.querySelectorAll('input, select, textarea').forEach(function (el) {
      el.addEventListener('blur', function () { validateField(el); });
      el.addEventListener('input', function () { clearFieldError(el); });
    });

    form.addEventListener('click', function(e) {
      var btn = e.target.closest('.btn-next, .btn-prev');
      if (!btn) return;
      var to = parseInt(btn.getAttribute('data-to'), 10);
      var currentStep = document.querySelector('.form-step.active');
      if (!currentStep) return;
      if (btn.classList.contains('btn-next')) {
        var required = currentStep.querySelectorAll('[required]');
        var valid = true;
        for (var i = 0; i < required.length; i++) {
          if (!validateField(required[i])) valid = false;
        }
        if (!valid) { showStatus('Please fill out all required fields correctly before proceeding.', true); return; }
      }
      goToStep(to);
    });

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      statusEl.style.display = 'none';
      var allValid = true;
      form.querySelectorAll('[required]').forEach(function (el) { if (!validateField(el)) allValid = false; });
      if (!allValid) { showStatus('Please fill out all required fields correctly.', true); return; }
      var photoInput = document.getElementById('studentPhoto');
      var photoFile = photoInput && photoInput.files[0];
      if (photoFile && photoFile.size > MAX_PHOTO_BYTES) { showStatus('Student photo must be under 500KB. Please choose a smaller file.', true); return; }
      var submitBtn = form.querySelector('.submit-btn');
      var originalLabel = submitBtn ? submitBtn.innerHTML : '';
      if (submitBtn) { submitBtn.disabled = true; submitBtn.classList.add('loading'); submitBtn.innerHTML = '<span class="spinner"></span> Submitting...'; }
      try {
        var formData = new FormData(form);
        var data = Object.fromEntries(formData.entries());
        delete data.studentPhoto; delete data.birthCertificate; delete data.bleCertificate;
        data.dob_bs = data.dob ? adToBsStr(data.dob) : '';
        var birthEl = document.getElementById('birthCertificate');
        var bleEl = document.getElementById('bleCertificate');
        var files = await Promise.all([
          photoFile ? fileToDataUrl(photoFile) : null,
          (birthEl && birthEl.files && birthEl.files[0]) ? fileToDataUrl(birthEl.files[0]) : null,
          (bleEl && bleEl.files && bleEl.files[0]) ? fileToDataUrl(bleEl.files[0]) : null
        ]);
        var application = {
          id: 'app_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
          submitted_at: new Date().toISOString(),
          status: 'pending',
          ...data,
          studentPhoto: files[0],
          birthCertificate: files[1],
          bleCertificate: files[2]
        };
        try { await supabase.insert('admissions', application, { returnColumns: ['id'] }); } catch(err) {
          var existing = JSON.parse(localStorage.getItem('sss_admissions') || '[]');
          existing.push(application);
          localStorage.setItem('sss_admissions', JSON.stringify(existing));
        }
        showStatus('Thank you! Your admission application has been submitted. The school office will contact you soon.', false);
        form.reset();
        form.querySelectorAll('.form-group').forEach(function (g) { g.classList.remove('success', 'error'); });
        goToStep(1);
      } catch (err) {
        console.error('Admission submission failed:', err);
        showStatus('Something went wrong while submitting your application. Please try again or contact the school office.', true);
      } finally {
        if (submitBtn) { submitBtn.disabled = false; submitBtn.classList.remove('loading'); submitBtn.innerHTML = originalLabel; }
      }
    });
  }
};

function initMarqueeNav(wrapper, kind, count) {
  if (!wrapper) return;
  var track = wrapper.querySelector('.teachers-track, .staff-track, .gallery-track');
  if (!track) return;
  if (wrapper._marqueeNav) wrapper._marqueeNav.destroy();

  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var setSize = count > 0 ? count : Math.floor(track.children.length / 2);
  var off = 0, half = 0, step = 260, speed = 0;
  var rafId = null, animId = null, lastTs = 0, holdUntil = 0;
  var hovering = false, focused = false, inView = true, animating = false, scrollable = false;
  var destroyed = false, io = null, ro = null;

  function now() { return window.performance && performance.now ? performance.now() : Date.now(); }

  function makeBtn(cls, dir) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'marquee-nav ' + cls;
    b.setAttribute('aria-label', (dir < 0 ? 'Previous ' : 'Next ') + (kind || 'items'));
    b.innerHTML = '<i class="fas fa-chevron-' + (dir < 0 ? 'left' : 'right') + '" aria-hidden="true"></i>';
    b.addEventListener('click', function (e) { e.preventDefault(); stepBy(dir); });
    return b;
  }

  var prevBtn = makeBtn('prev', -1);
  var nextBtn = makeBtn('next', 1);
  wrapper.appendChild(prevBtn);
  wrapper.appendChild(nextBtn);
  track.style.animation = 'none';

  function apply() { track.style.transform = 'translate3d(' + (-off) + 'px,0,0)'; }

  function normalize() { off = half > 0 ? ((off % half) + half) % half : 0; }

  function fillTrack() {
    if (!setSize || setSize < 1) return;
    var first = track.children[0];
    var marker = track.children[setSize];
    if (!first || !marker) return;
    var period = marker.offsetLeft - first.offsetLeft;
    if (!period || period <= 0) return;
    var guard = 0;
    while (track.scrollWidth < wrapper.clientWidth + period && guard < 20) {
      for (var i = 0; i < setSize; i++) {
        var src = track.children[i];
        if (!src) break;
        track.appendChild(src.cloneNode(true));
      }
      guard++;
    }
  }

  function measure() {
    fillTrack();
    var kids = track.children;
    var first = kids[0];
    var marker = kids[setSize];
    half = (first && marker) ? (marker.offsetLeft - first.offsetLeft) : (track.scrollWidth / 2);
    if (!half || half < 0) half = 0;
    step = kids.length > 1 ? (kids[1].offsetLeft - first.offsetLeft) : (first ? first.offsetWidth : 260);
    if (!step || step < 0) step = first ? first.offsetWidth : 260;
    speed = half / 90000;
    if (half > 0) normalize(); else off = 0;
    scrollable = track.scrollWidth > wrapper.clientWidth + 4;
    prevBtn.hidden = !scrollable;
    nextBtn.hidden = !scrollable;
    if (!scrollable) off = 0;
    apply();
  }

  function animateTo(to, duration) {
    if (animId) { cancelAnimationFrame(animId); animId = null; }
    animating = true;
    if (reduce || duration <= 0 || !half) {
      off = to;
      normalize();
      apply();
      animating = false;
      return;
    }
    var from = off, start = now();
    function tick(ts) {
      if (destroyed) return;
      var p = Math.min(1, (ts - start) / duration);
      var e = 1 - Math.pow(1 - p, 3);
      off = from + (to - from) * e;
      apply();
      if (p < 1) {
        animId = requestAnimationFrame(tick);
      } else {
        animId = null;
        off = to;
        normalize();
        apply();
        animating = false;
      }
    }
    animId = requestAnimationFrame(tick);
  }

  function stepBy(dir) {
    if (!half || !scrollable) return;
    holdUntil = now() + 2500;
    normalize();
    apply();
    var to;
    if (dir > 0) {
      to = off + step;
    } else {
      if (off < step) off += half;
      to = off - step;
    }
    animateTo(to, 450);
  }

  function loop(ts) {
    if (destroyed) return;
    rafId = requestAnimationFrame(loop);
    if (!lastTs) lastTs = ts;
    var dt = ts - lastTs;
    lastTs = ts;
    if (reduce || !half || !scrollable || animating || hovering || focused || !inView || document.hidden || ts < holdUntil) return;
    if (dt > 100) dt = 100;
    off += speed * dt;
    if (off >= half) off -= half;
    apply();
  }

  var canHover = window.matchMedia('(hover: hover)').matches;
  function onEnter() { if (canHover) hovering = true; }
  function onLeave() { hovering = false; }
  function onFocusIn() { focused = true; }
  function onFocusOut(e) { if (!wrapper.contains(e.relatedTarget)) focused = false; }
  function onKey(e) {
    if (e.key === 'ArrowLeft') { e.preventDefault(); stepBy(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); stepBy(1); }
  }
  function onResize() { measure(); }

  wrapper.addEventListener('mouseenter', onEnter);
  wrapper.addEventListener('mouseleave', onLeave);
  wrapper.addEventListener('focusin', onFocusIn);
  wrapper.addEventListener('focusout', onFocusOut);
  wrapper.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);

  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver(function (entries) {
      inView = entries[0].isIntersecting;
      lastTs = 0;
    }, { rootMargin: '150px' });
    io.observe(wrapper);
  }
  if ('ResizeObserver' in window) {
    ro = new ResizeObserver(function () { measure(); });
    ro.observe(track);
  }

  measure();
  rafId = requestAnimationFrame(loop);

  wrapper._marqueeNav = {
    destroy: function () {
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (animId) cancelAnimationFrame(animId);
      if (io) io.disconnect();
      if (ro) ro.disconnect();
      window.removeEventListener('resize', onResize);
      wrapper.removeEventListener('mouseenter', onEnter);
      wrapper.removeEventListener('mouseleave', onLeave);
      wrapper.removeEventListener('focusin', onFocusIn);
      wrapper.removeEventListener('focusout', onFocusOut);
      wrapper.removeEventListener('keydown', onKey);
      if (prevBtn.parentNode) prevBtn.parentNode.removeChild(prevBtn);
      if (nextBtn.parentNode) nextBtn.parentNode.removeChild(nextBtn);
      track.style.animation = '';
      track.style.transform = '';
      wrapper._marqueeNav = null;
    }
  };
}

function getPlaceholderImage(name) {
  var initial = name ? name.charAt(0).toUpperCase() : 'T';
  return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect fill="#1a3a5c" width="100" height="100"/><text x="50" y="60" text-anchor="middle" fill="white" font-size="40">' + initial + '</text></svg>');
}

function openLightbox(src, caption, index) {
  var lb = document.getElementById('lightbox');
  if (!lb) return;
  lb.dataset.index = index || 0;
  var imgEl = document.getElementById('lightboxImg');
  if (imgEl) {
    imgEl.src = decodeURIComponent(src);
    imgEl.alt = decodeURIComponent(caption || '') || 'School gallery image';
  }
  var capEl = document.getElementById('lightboxCaption');
  if (capEl) capEl.textContent = decodeURIComponent(caption || '') || '';
  lb.classList.add('show');
  document.body.style.overflow = 'hidden';
  var hasNav = window._galleryImages && window._galleryImages.length > 1;
  var prev = document.getElementById('lbPrev');
  var next = document.getElementById('lbNext');
  if (prev) prev.style.display = hasNav ? '' : 'none';
  if (next) next.style.display = hasNav ? '' : 'none';
}

function closeLightbox() {
  var lb = document.getElementById('lightbox');
  if (lb) lb.classList.remove('show');
  document.body.style.overflow = '';
}

function navigateLightbox(dir) {
  var images = window._galleryImages || [];
  if (images.length < 2) return;
  var lb = document.getElementById('lightbox');
  if (!lb) return;
  var idx = parseInt(lb.dataset.index || '0');
  var next = idx + dir;
  if (next < 0) next = images.length - 1;
  if (next >= images.length) next = 0;
  var img = images[next];
  var src = img.src || img.image_url || '';
  var cap = img.caption || '';
  openLightbox(src, cap, next);
}

function closeWorkModal() {
  if (typeof App !== 'undefined' && App.closeWorkModal) App.closeWorkModal();
  else {
    var modal = document.getElementById('activityWorkModal');
    if (modal) modal.hidden = true;
    document.body.style.overflow = '';
  }
}

document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') { closeLightbox(); closeWorkModal(); }
  if (e.key === 'ArrowLeft') navigateLightbox(-1);
  if (e.key === 'ArrowRight') navigateLightbox(1);
});

document.addEventListener('DOMContentLoaded', function () { App.init(); });

if (typeof module !== 'undefined') module.exports = { App, openLightbox, closeLightbox, closeWorkModal };
