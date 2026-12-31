/* OPTIMIZED DATASTORE
   - Minimal column selection for all queries
   - Client-side cache with CacheManager
   - Batch API for dashboard (single round-trip)
   - Compressed image uploads (WebP, resize)
   - Optimized seed data */

const DataStore = {
  PREFIX: 'sss_',

  /* Keys that live only in localStorage/CacheManager — there is no Supabase
     table behind them, so a network call is wasted (and always fails). */
  LOCAL_ONLY_KEYS: { HOMEPAGE_VISIBILITY: true },

  TABLES: {
    SETTINGS: 'site_settings',
    SLIDES: 'slides',
    ABOUT: 'about',
    STATS: 'stats',
    NOTICES: 'notices',
    PROGRAMS: 'programs',
    TEACHERS: 'teachers',
    STAFF: 'staff',
    STUDENTS: 'students',
    GALLERY: 'gallery',
    STUDENT_WORKS: 'student_works',
    EVENTS: 'events',
    TESTIMONIALS: 'testimonials',
    MARQUEE: 'marquee',
    ADMISSIONS: 'admissions'
  },

  _cache: {},
  _prevKeys: {},

  getColumns(key) {
    const table = this.TABLES[key] || key;
    return supabase.columns(table);
  },

  async get(key, opts) {
    opts = opts || {};
    const table = this.TABLES[key] || key;
    if (this._cache[key] && !opts.force) {
      if (Array.isArray(this._cache[key]) && this._cache[key].length === 0) {
        const local = localStorage.getItem(this.PREFIX + key);
        if (local) {
          try {
            const parsed = JSON.parse(local);
            if (Array.isArray(parsed) && parsed.length > 0) {
              this._cache[key] = parsed;
              CacheManager.set(key, parsed);
              return parsed;
            }
          } catch (e2) {}
        }
      }
      return this._cache[key];
    }

    if (this.LOCAL_ONLY_KEYS[key]) {
      const cached = CacheManager.get(key);
      if (cached !== null && !opts.force) {
        this._cache[key] = cached;
        return cached;
      }
      const localOnly = localStorage.getItem(this.PREFIX + key);
      const parsed = localOnly ? JSON.parse(localOnly) : null;
      if (parsed !== null) {
        this._cache[key] = parsed;
        CacheManager.set(key, parsed);
      }
      return parsed;
    }

    const cached = CacheManager.get(key);
    if (cached !== null && !opts.force) {
      if (Array.isArray(cached) && cached.length === 0) {
        const local = localStorage.getItem(this.PREFIX + key);
        if (local) {
          try {
            const parsed = JSON.parse(local);
            if (Array.isArray(parsed) && parsed.length > 0) {
              this._cache[key] = parsed;
              return parsed;
            }
          } catch (e2) {}
        }
      }
      this._cache[key] = cached;
      return cached;
    }

    const qOpts = { ...opts };
    if (!qOpts.select) qOpts.select = this.getColumns(key);

    try {
      const { data, error } = await supabase.select(table, qOpts);
      if (error) throw error;
      let result;
      if (table === 'site_settings') {
        result = data && data.length ? data[0] : null;
        if (result) delete result.id;
      } else if (table === 'marquee') {
        result = data && data.length ? data[0] : null;
        if (result) { result.items = typeof result.items === 'string' ? JSON.parse(result.items) : (result.items || []); delete result.id; }
      } else {
        result = data || [];
      }
      if (Array.isArray(result) && result.length === 0) {
        const local = localStorage.getItem(this.PREFIX + key);
        if (local) {
          try {
            const parsed = JSON.parse(local);
            if (Array.isArray(parsed) && parsed.length > 0) {
              this._cache[key] = parsed;
              return parsed;
            }
          } catch (e2) {}
        }
      }
      this._cache[key] = result;
      CacheManager.set(key, result);
      return result;
    } catch (e) {
      console.warn('Supabase fallback to localStorage for ' + key, e);
      const local = localStorage.getItem(this.PREFIX + key);
      return local ? JSON.parse(local) : null;
    }
  },

  /* Batch fetch only counts for dashboard - single API pattern */
  async getDashboardStats() {
    try {
      return await supabase.dashboardStats();
    } catch (e) {
      console.warn('Dashboard stats fallback:', e);
      return {};
    }
  },

  async set(key, value) {
    if (this.LOCAL_ONLY_KEYS[key]) {
      this._cache[key] = value;
      CacheManager.invalidate(key);
      try { localStorage.setItem(this.PREFIX + key, JSON.stringify(value)); } catch (e) {}
      return value;
    }
    const table = this.TABLES[key] || key;
    this._cache[key] = value;
    CacheManager.invalidate(key);
    try {
      if (table === 'site_settings' || table === 'about' || table === 'stats' || table === 'marquee') {
        const record = { id: 1, ...value };
        const { data: existing } = await supabase.select(table, { id: 1, select: 'id' });
        if (existing && existing.length) {
          await supabase.update(table, 1, record);
        } else {
          await supabase.insert(table, record);
        }
      } else {
        const records = Array.isArray(value) ? value : [];
        for (const item of records) {
          if (item.id) {
            const { data: found } = await supabase.select(table, { id: item.id, select: 'id' });
            if (found && found.length) {
              await supabase.update(table, item.id, item);
            } else {
              await supabase.insert(table, item);
            }
          } else {
            await supabase.insert(table, item);
          }
        }
        const removedIds = (this._prevKeys[key])
          ? this._prevKeys[key].filter(p => !records.some(r => r.id === p.id)).map(p => p.id)
          : [];
        for (const rid of removedIds) {
          await supabase.delete(table, rid);
        }
        this._prevKeys[key] = records;
      }
      localStorage.setItem(this.PREFIX + key, JSON.stringify(value));
    } catch (e) {
      console.warn('Supabase write fallback to localStorage for ' + key, e);
      try { localStorage.setItem(this.PREFIX + key, JSON.stringify(value)); } catch (e2) {}
    }
  },

  async push(key, item) {
    if (this.LOCAL_ONLY_KEYS[key]) {
      const arr = JSON.parse(localStorage.getItem(this.PREFIX + key) || '[]');
      item.id = item.id || (Date.now() + Math.random().toString(36).substr(2, 9));
      item.created_at = new Date().toISOString();
      arr.push(item);
      localStorage.setItem(this.PREFIX + key, JSON.stringify(arr));
      this._cache[key] = arr;
      CacheManager.invalidate(key);
      return item;
    }
    const table = this.TABLES[key] || key;
    item.id = item.id || (Date.now() + Math.random().toString(36).substr(2, 9));
    item.created_at = new Date().toISOString();
    CacheManager.invalidate(key);
    try {
      const { data } = await supabase.insert(table, item);
      const inserted = data || item;
      const base = Array.isArray(this._cache[key]) ? this._cache[key] : JSON.parse(localStorage.getItem(this.PREFIX + key) || '[]');
      const arr = Array.isArray(base) ? base.slice() : [];
      if (!arr.find(function (x) { return String(x.id) === String(inserted.id); })) arr.push(inserted);
      localStorage.setItem(this.PREFIX + key, JSON.stringify(arr));
      this._cache[key] = arr;
      CacheManager.set(key, arr);
      return inserted;
    } catch (e) {
      console.warn('Supabase push fallback for ' + key, e);
      const arr = JSON.parse(localStorage.getItem(this.PREFIX + key) || '[]');
      arr.push(item);
      localStorage.setItem(this.PREFIX + key, JSON.stringify(arr));
      this._cache[key] = arr;
      CacheManager.set(key, arr);
      return item;
    }
  },

  async update(key, id, newData) {
    if (this.LOCAL_ONLY_KEYS[key]) {
      const arr = JSON.parse(localStorage.getItem(this.PREFIX + key) || '[]');
      const idx = arr.findIndex(item => String(item.id) === String(id));
      if (idx !== -1) {
        arr[idx] = { ...arr[idx], ...newData, updatedAt: new Date().toISOString() };
        localStorage.setItem(this.PREFIX + key, JSON.stringify(arr));
        this._cache[key] = arr;
        CacheManager.invalidate(key);
      }
      return;
    }
    const table = this.TABLES[key] || key;
    CacheManager.invalidate(key);
    try {
      await supabase.update(table, id, newData);
      const arr = JSON.parse(localStorage.getItem(this.PREFIX + key) || '[]');
      const idx = arr.findIndex(item => String(item.id) === String(id));
      if (idx !== -1) {
        arr[idx] = { ...arr[idx], ...newData, updatedAt: new Date().toISOString() };
      }
      localStorage.setItem(this.PREFIX + key, JSON.stringify(arr));
      this._cache[key] = arr;
      CacheManager.set(key, arr);
    } catch (e) {
      console.warn('Supabase update fallback for ' + key, e);
      const arr = JSON.parse(localStorage.getItem(this.PREFIX + key) || '[]');
      const idx = arr.findIndex(item => String(item.id) === String(id));
      if (idx !== -1) {
        arr[idx] = { ...arr[idx], ...newData, updatedAt: new Date().toISOString() };
        localStorage.setItem(this.PREFIX + key, JSON.stringify(arr));
        this._cache[key] = arr;
      }
    }
  },

  async delete(key, id) {
    if (this.LOCAL_ONLY_KEYS[key]) {
      let arr = JSON.parse(localStorage.getItem(this.PREFIX + key) || '[]');
      arr = arr.filter(item => String(item.id) !== String(id));
      localStorage.setItem(this.PREFIX + key, JSON.stringify(arr));
      this._cache[key] = arr;
      CacheManager.invalidate(key);
      return;
    }
    const table = this.TABLES[key] || key;
    CacheManager.invalidate(key);
    try {
      await supabase.delete(table, id);
      let arr = JSON.parse(localStorage.getItem(this.PREFIX + key) || '[]');
      arr = arr.filter(item => String(item.id) !== String(id));
      localStorage.setItem(this.PREFIX + key, JSON.stringify(arr));
      this._cache[key] = arr;
      CacheManager.set(key, arr);
    } catch (e) {
      console.warn('Supabase delete fallback for ' + key, e);
      let arr = JSON.parse(localStorage.getItem(this.PREFIX + key) || '[]');
      arr = arr.filter(item => String(item.id) !== String(id));
      localStorage.setItem(this.PREFIX + key, JSON.stringify(arr));
      this._cache[key] = arr;
    }
  },

  async clear(key) {
    if (this.LOCAL_ONLY_KEYS[key]) {
      delete this._cache[key];
      localStorage.removeItem(this.PREFIX + key);
      CacheManager.invalidate(key);
      return;
    }
    const table = this.TABLES[key] || key;
    CacheManager.invalidate(key);
    try {
      await supabase.clear(table);
    } catch (e) {
      console.warn('Supabase clear fallback for ' + key, e);
    }
    delete this._cache[key];
    localStorage.removeItem(this.PREFIX + key);
  }
};

const NepaliDate = {
  months: ['Baisakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin', 'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra'],
  days: ['Aaitbaar', 'Sombar', 'Mangalbar', 'Budhbar', 'Bihibar', 'Shukrabar', 'Shanibar'],

  today() {
    const now = new Date();
    const bs = this.convertToBS(now);
    return bs.year + ' ' + this.months[bs.month - 1] + ' ' + bs.day;
  },

  convertToBS(date) {
    const d = date ? new Date(date) : new Date();
    if (typeof adToBs === 'function') {
      const converted = adToBs(d);
      if (converted) return { year: converted.year, month: converted.month, day: converted.day };
    }
    // Fallback: 2083 academic year anchored to Baisakh 1 = Apr 14 2026
    const DAY = 86400000;
    const anchor = new Date(2026, 3, 14);
    const diff = Math.floor((d.getTime() - anchor.getTime()) / DAY);
    let year = BS_YEAR;
    if (diff < 0) { year--; diff += 365; }
    let month = 0;
    while (month < 12 && diff >= BS_MONTH_DAYS[month]) { diff -= BS_MONTH_DAYS[month]; month++; }
    if (month >= 12) { year++; month = 0; }
    return { year, month: month + 1, day: diff + 1 };
  },

  formatDate(dateStr) {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    const bs = this.convertToBS(date);
    return bs.day + ' ' + this.months[bs.month - 1] + ' ' + bs.year;
  }
};

function compressImage(file, maxWidth, quality) {
  maxWidth = maxWidth || 800;
  quality = quality || 0.6;
  return new Promise(function (resolve) {
    var reader = new FileReader();
    reader.onload = function (e) {
      var img = new Image();
      img.onload = function () {
        var canvas = document.createElement('canvas');
        var ctx = canvas.getContext('2d');
        if (!ctx) { resolve(null); return; }
        var width = img.width;
        var height = img.height;
        if (width > maxWidth) { height = (height * maxWidth) / width; width = maxWidth; }
        canvas.width = width;
        canvas.height = height;
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/webp', quality));
      };
      img.onerror = function () { resolve(null); };
      img.src = e.target.result;
    };
    reader.onerror = function () { resolve(null); };
    reader.readAsDataURL(file);
  });
}

function fileToBase64(file) {
  return new Promise(function (resolve, reject) {
    var reader = new FileReader();
    reader.onload = function () { resolve(reader.result); };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function showToast(message, type) {
  type = type || 'success';
  var toast = document.createElement('div');
  toast.className = 'toast toast-' + type;
  toast.innerHTML = '<span>' + message + '</span><button onclick="this.parentElement.remove()">&times;</button>';
  document.body.appendChild(toast);
  setTimeout(function () { toast.classList.add('show'); }, 10);
  setTimeout(function () {
    toast.classList.remove('show');
    setTimeout(function () { toast.remove(); }, 300);
  }, 3000);
}

async function seedData() {
  try {
    const { data: existing } = await supabase.select('site_settings', { limit: 1, select: 'id' });
    if (existing && existing.length) {
      await seedTeachers();
      await seedStaff();
      await seedGallery();
      return;
    }
  } catch (e) {
    if (localStorage.getItem('sss_settings')) {
      seedLocalTeachers();
      seedLocalStaff();
      seedLocalGallery();
      return;
    }
  }

  const settings = {
    schoolName: 'Shree Saraswati Secondary School',
    tagline: '\u0936\u093f\u0915\u094d\u0937\u093e \u0928\u0948 \u0938\u0936\u0915\u094d\u0924\u093f\u0915\u0930\u0923',
    established: '2016 BS 17th Bhadra',
    address: 'Satyawati-6, Johang, Gulmi, Lumbini Province',
    phone: '+977-9857064140',
    email: 'saraswatischool60@gmail.com',
    adminUsername: 'amitrazbanc',
    adminPassword: 'school1122@',
    logo: '',
    facebook: '',
    youtube: '',
    mapUrl: ''
  };
  try {
    await supabase.upsert('site_settings', { id: 1, ...settings });

      await supabase.insert('slides', [
      { id: '1', title: 'Welcome to Shree Saraswati Secondary School', subtitle: 'Empowering students through quality education since 2016', btn_text: 'Learn More', btn_link: '#about', image_url: 'assets/images/General Block.webp', sort_order: 1 },
      { id: '2', title: 'Technical Education', subtitle: 'Computer Engineering for Grade 9-12', btn_text: 'View Programs', btn_link: '#programs', image_url: 'assets/images/Technical Block.webp', sort_order: 2 }
    ]);

    await supabase.upsert('about', { id: 1,
      history: 'We started our journey on 17th Bhadra, 2016 B.S. with a simple but powerful dream: to bring quality education to the children of Gulmi.',
      vision: 'To be a recognized leader in technical and vocational education that produces competent, innovative, and globally competitive professionals. Empowering students to drive economic growth and adapt to changing industry technologies.',
      mission: 'To provide high-quality, hands-on training that bridges the gap between education and employment. Equipping learners with practical skills, fostering entrepreneurship, and meeting the specific needs of local and global labor markets.',
      values: 'Quality: Maintaining high standards in teaching, tools, and student performance.\nInclusivity: Offering equal access, fair treatment, and support for all diverse and marginalized learners.\nIntegrity: Acting with honesty, accountability, and strong professional ethics.\nInnovation: Encouraging creative thinking, modern digital tools, and problem-solving.\nCollaboration: Building strong partnerships with local businesses and industries to secure jobs for graduates.',
      principal_name: 'Mr. Man Bahadur Thapa',
      principal_message: 'Dear Students, Parents, and Well-wishers, it is my privilege to welcome you to Shree Saraswati Secondary School, where general and technical education go hand in hand. With a dedicated team of teachers and staff, we are committed to quality education that builds strong character, practical skills, and a lifelong love of learning. I believe every child can succeed when supported by caring teachers and engaged families, and I look forward to working together to help each student reach their full potential.',
      principal_photo: 'assets/images/Teaching Staff/Man Bahadur Thapa.webp',
      general_block: 'Our General Block offers comprehensive education from ECD through Grade 12.',
      technical_block: 'Our Technical Block offers Computer Engineering education for Grade 9-12.'
    });

    await supabase.upsert('stats', { id: 1, students: 800, teachers: 45, staff: 6, graduates: 1200, years: 8 });

    await supabase.insert('notices', [
      { id: 'n1', title: 'Admission Open for 2083', date: '2082-12-01', content: 'Admissions are now open for all classes.', priority: 'urgent' },
      { id: 'n2', title: 'Annual Examination Schedule', date: '2082-11-15', content: 'The annual examination schedule has been published.', priority: 'normal' },
    ]);

    await supabase.insert('programs', [
      { id: 'p1', name: 'ECD / Nursery', description: 'Early Childhood Development', visible: true, type: 'ecd', sort_order: 1 },
      { id: 'p8', name: 'Computer Engineering', description: 'Technical education (Grade 9-12)', visible: true, type: 'technical', sort_order: 8, subjects: JSON.stringify([{ name: 'Programming' }, { name: 'Web Technology' }]) }
    ]);

    await supabase.insert('teachers', teacherData);
    await supabase.upsert('marquee', { id: 1, enabled: true, text: 'Welcome', items: JSON.stringify([{ text: 'Admissions Open' }]) });

    DataStore._cache = {};
    CacheManager.invalidateAll();
    localStorage.setItem('sss_seeded', 'true');
  } catch (e) {
    console.warn('Supabase seeding failed, using localStorage fallback', e);
    localStorage.setItem('sss_site_settings', JSON.stringify(settings));
    localStorage.setItem('sss_slides', JSON.stringify([]));
    localStorage.setItem('sss_about', JSON.stringify({}));
    localStorage.setItem('sss_stats', JSON.stringify({}));
    localStorage.setItem('sss_notices', JSON.stringify([]));
    localStorage.setItem('sss_programs', JSON.stringify([]));
    localStorage.setItem('sss_teachers', JSON.stringify(teacherData));
    localStorage.setItem('sss_staff', JSON.stringify(staffData));
    localStorage.setItem('sss_gallery', JSON.stringify(galleryData));
    localStorage.setItem('sss_marquee', JSON.stringify({ enabled: true, items: [{ text: 'Admissions Open' }], text: 'Welcome' }));
    localStorage.setItem('sss_seeded', 'true');
  }
}

var teacherData = [
  { id: 't1', name: 'Arjun Prashad Sharma Dhakal', subject: 'Nepali (G3, G4, G5, G6)', qualification: 'Intermediate or +2', block: 'General', photo_url: 'assets/images/Teaching Staff/Arjun Prasad Dhakal.webp' },
  { id: 't2', name: 'Gayatri Acharya Regmi', subject: 'Social Studies & Human Value Education (G8, G9, G10)', qualification: 'Bachelors', block: 'General', photo_url: 'assets/images/Teaching Staff/Gayatrai.webp' },
  { id: 't3', name: 'Kalpana Bhattarai', subject: 'Nepali, English, Mathematics (ECED)', qualification: 'Intermediate or +2', block: 'General', photo_url: 'assets/images/Teaching Staff/Kalpana Bhattrai.webp' },
  { id: 't4', name: 'Shreedhar Gautam', subject: 'English (G10, G11, G12)', qualification: 'Bachelors', block: 'General', photo_url: 'assets/images/Teaching Staff/Shreedhar Gautam.webp', designation: 'Assistant Head Teacher' },
  { id: 't5', name: 'Maniram Gautam', subject: 'Mathematics (G8, G9, G10, G12)', qualification: 'Masters', block: 'General', photo_url: 'assets/images/Teaching Staff/Man ram Gautam.webp' },
  { id: 't6', name: 'Amrita Parajuli', subject: 'Science & Technology (G2, G3, G4, G5)', qualification: 'Bachelors', block: 'General', photo_url: 'assets/images/Teaching Staff/Amrita Parajuli.webp' },
  { id: 't7', name: 'Dhan Bahadur Kala', subject: 'Mathematics (G3, G4, G5, G6, G7)', qualification: 'Intermediate or +2', block: 'General', photo_url: 'assets/images/Teaching Staff/Dhan Bahadur Kala.webp' },
  { id: 't8', name: 'Homnath Pokhrel', subject: 'English (T9, T10, T11, T12)', qualification: 'Bachelors', block: 'General', photo_url: 'assets/images/Teaching Staff/Homnath Pokheral.webp' },
  { id: 't9', name: 'Harikala Nepali', subject: 'Nepali (G3, G4, G5, G7, G8)', qualification: 'Bachelors', block: 'General', photo_url: 'assets/images/Teaching Staff/Harikala Nepali.webp' },
  { id: 't10', name: 'Er. Amit Rajbanshi', subject: 'Visual Programming (T9, T10, T11, T12)', qualification: 'Masters', block: 'Technical', photo_url: 'assets/images/Teaching Staff/Er. Amit Rajbanshi.webp' },
  { id: 't11', name: 'Keshav Raj Dhakal', subject: 'Physics (T9, T10, T11, T12)', qualification: 'Masters', block: 'Technical', photo_url: 'assets/images/Teaching Staff/Keshab Raj DHakal.webp' },
  { id: 't12', name: 'Bhojraj Dhakal', subject: 'English (G3, G4, G5)', qualification: 'Intermediate or +2', block: 'General', photo_url: 'assets/images/Teaching Staff/Bhojraj Dhakal.webp' },
  { id: 't13', name: 'Devi Kumari Thapa', subject: 'Nepali (T9, T10, T11, T12)', qualification: 'Masters', block: 'General', photo_url: 'assets/images/Teaching Staff/Devi KUmari Thapa.webp' },
  { id: 't14', name: 'Santosh Basnet', subject: 'Chemistry (T9, T10, T11, T12)', qualification: 'Masters', block: 'Technical', photo_url: 'assets/images/Teaching Staff/Santosh Basnet.webp' },
  { id: 't15', name: 'Man Bahadur Thapa', subject: 'Social Studies & Human Value Education (G9, G10, G11, G12)', qualification: 'Masters', block: 'General', photo_url: 'assets/images/Teaching Staff/Man Bahadur Thapa.webp', designation: 'Head Teacher' },
  { id: 't16', name: 'Surendra Prasad Poudel', subject: 'English (G1-G12)', qualification: 'Masters', block: 'General', photo_url: 'assets/images/Teaching Staff/Surendra kumar Paudel.webp' },
  { id: 't17', name: 'Denim Kumar Ale', subject: 'Computer Science (G7, G9-G10)', qualification: 'Bsc.CSIT', block: 'Technical', photo_url: 'assets/images/Teaching Staff/Danim Kumar Ale.webp' },
  { id: 't18', name: 'Shristi Bhandari', subject: 'Computer Education (G2, G5, G7, G8, G9)', qualification: 'Intermediate or +2', block: 'Technical', photo_url: 'assets/images/Teaching Staff/Shristi Bhandari.webp' },
  { id: 't19', name: 'Chitra Bahadur Tharu', subject: 'Mathematics (T9, T10, T11, T12)', qualification: 'Masters', block: 'General', photo_url: 'assets/images/Teaching Staff/Chitra Bahadur Tharu.webp' },
  { id: 't20', name: 'Hem Raj Timilsina', subject: 'Nepali (G8, G11, G12)', qualification: 'Masters', block: 'General', photo_url: 'assets/images/Teaching Staff/Hemraj Timilsina.webp' },
  { id: 't23', name: 'Mahesh Paudel', subject: 'Nepali (G9, G10, G11, G12)', qualification: 'Masters', block: 'General', photo_url: 'assets/images/Teaching Staff/Mahesh Paudel.webp' },
  { id: 't24', name: 'Indira Pulami', subject: 'Nepali (G6, G7, G11, G12)', qualification: 'Bachelors', block: 'General', photo_url: 'assets/images/Teaching Staff/Indra Pulami.webp' },
  { id: 't25', name: 'Lelin Kumar Regmi', subject: 'Computer (T9, T10, T11, T12)', qualification: 'Bachelors', block: 'Technical', photo_url: 'assets/images/Teaching Staff/Lelin Kumar Regmi.jpeg' },
  { id: 't26', name: 'Er. Sarthak Aryal', subject: 'Computer Network (T9, T10, T11, T12)', qualification: 'Bachelors', block: 'Technical', photo_url: 'assets/images/Teaching Staff/Er. Sarthak Aryal.webp' },
  { id: 't27', name: 'Chemkali Kala Shrees', subject: 'Nepali, English, Mathematics (ECED)', qualification: 'Intermediate or +2', block: 'General', photo_url: 'assets/images/Teaching Staff/Chemkala Kala Shiris.webp' },
  { id: 't29', name: 'Dhanesh Kumar Barai', subject: 'Science (G3-G5)', qualification: 'Masters', block: 'General', photo_url: 'assets/images/Teaching Staff/Ramesh Barai.webp' },
  { id: 't30', name: 'Sunil Ram Luhar', subject: 'Software Engineering and Project (T9, T10, T11, T12)', qualification: 'Bachelors', block: 'Technical', photo_url: 'assets/images/Teaching Staff/Sunil Ram Luhar.webp' },
  { id: 't31', name: 'Manisha Sunar', subject: 'English (G2, G3, G4, G5)', qualification: 'Intermediate or +2', block: 'General', photo_url: 'assets/images/Teaching Staff/Manisha Sunar.webp' }
];

var staffData = [
  { id: 's1', name: 'Nawaraj Dhakal', position: 'Support Staff (Peon)', block: 'General', photo_url: 'assets/images/Non Teaching Staff/Nawaraj Dhakal.webp' },
  { id: 's2', name: 'Manju Archarya', position: 'Support Staff (Peon)', block: 'General', photo_url: 'assets/images/Non Teaching Staff/Manju Archarya.webp' },
  { id: 's3', name: 'Bishnu Bhandari', position: 'Accountant', block: 'General', photo_url: 'assets/images/Non Teaching Staff/Bishnu Bhandari.webp' },
  { id: 's4', name: 'Laxmi BK', position: 'Support Staff (Sweeper)', block: 'General', photo_url: 'assets/images/Non Teaching Staff/Laxmi Bk.webp' }
];

async function seedTeachers() {
  try { await supabase.clear('teachers'); } catch(e) {}
  await supabase.insert('teachers', teacherData);
}

async function seedStaff() {
  try { await supabase.clear('staff'); } catch(e) {}
  await supabase.insert('staff', staffData);
}

function seedLocalTeachers() {
  localStorage.setItem('sss_teachers', JSON.stringify(teacherData));
}

function seedLocalStaff() {
  localStorage.setItem('sss_staff', JSON.stringify(staffData));
}

var galleryData = [
  { id:"g0", src:"assets/images/Farewell%20SLC%202082/IMG-20260424-WA0144.webp", category:"graduation", caption:"Farewell SLC 2082" },
  { id:"g1", src:"assets/images/Farewell%20SLC%202082/IMG-20260424-WA0145.webp", category:"graduation", caption:"Farewell SLC 2082" },
  { id:"g2", src:"assets/images/Farewell%20SLC%202082/IMG-20260424-WA0147.webp", category:"graduation", caption:"Farewell SLC 2082" },
  { id:"g3", src:"assets/images/Farewell%20SLC%202082/IMG-20260424-WA0150.webp", category:"graduation", caption:"Farewell SLC 2082" },
  { id:"g4", src:"assets/images/Farewell%20SLC%202082/IMG-20260424-WA0151.webp", category:"graduation", caption:"Farewell SLC 2082" },
  { id:"g5", src:"assets/images/Farewell%20SLC%202082/IMG-20260424-WA0153.webp", category:"graduation", caption:"Farewell SLC 2082" },
  { id:"g6", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0005%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g7", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0006%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g8", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0007%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g9", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0008%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g10", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0009%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g11", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0010%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g12", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0011%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g13", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0012%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g14", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0013%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g15", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0014%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g16", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0015%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g17", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0016%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g18", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0017%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g19", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0018%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g20", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0019%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g21", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0020%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g22", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0021%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g23", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0022%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g24", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0023%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g25", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0024%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g26", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0025%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g27", src:"assets/images/General%20Farewell%20SEE%202082/IMG-20260325-WA0026%281%29.webp", category:"events", caption:"Farewell SEE 2082 (General)" },
  { id:"g28", src:"assets/images/Lab/IMG20240626090858.webp", category:"lab", caption:"Lab & Technical" },
  { id:"g29", src:"assets/images/Lab/IMG20240628151550.webp", category:"lab", caption:"Lab & Technical" },
  { id:"g30", src:"assets/images/Lab/IMG20240628151556.webp", category:"lab", caption:"Lab & Technical" },
  { id:"g31", src:"assets/images/Lab/IMG20240628155138.webp", category:"lab", caption:"Lab & Technical" },
  { id:"g32", src:"assets/images/Lab/IMG20240628155206.webp", category:"lab", caption:"Lab & Technical" },
  { id:"g33", src:"assets/images/Lab/IMG20240628155233.webp", category:"lab", caption:"Lab & Technical" },
  { id:"g34", src:"assets/images/Lab/IMG20240628155258.webp", category:"lab", caption:"Lab & Technical" },
  { id:"g35", src:"assets/images/Lab/smartboard.webp", category:"lab", caption:"Lab & Technical" },
  { id:"g36", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325161434.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g37", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325161545.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g38", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325161620.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g39", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325161710.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g40", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325161711.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g41", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325161732.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g42", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325161802.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g43", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325161805.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g44", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325161819.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g45", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325161822.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g46", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325161913.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g47", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325161920.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g48", src:"assets/images/Technical%20Farewell%20SEE%202082/IMG20260325162331.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g49", src:"assets/images/Technical%20Farewell%20SEE%202082/SEE%20English%20Teacher.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g50", src:"assets/images/Technical%20Farewell%20SEE%202082/SEE%20Nepali%20Teacher.webp", category:"graduation", caption:"Farewell SEE 2082 (Technical)" },
  { id:"g51", src:"assets/images/Trip/IMG-20241209-WA0028.webp", category:"trip", caption:"School Trip 2081" },
  { id:"g52", src:"assets/images/Trip/IMG-20241209-WA0030.webp", category:"trip", caption:"School Trip 2081" },
  { id:"g53", src:"assets/images/Trip/IMG-20241209-WA0041.webp", category:"trip", caption:"School Trip 2081" },
  { id:"g54", src:"assets/images/Trip/IMG-20241209-WA0049.webp", category:"trip", caption:"School Trip 2081" },
  { id:"g55", src:"assets/images/Trip/IMG-20241209-WA0073.webp", category:"trip", caption:"School Trip 2081" },
  { id:"g56", src:"assets/images/Trip/IMG-20241209-WA0213.webp", category:"trip", caption:"School Trip 2081" },
  { id:"g57", src:"assets/images/Trip/IMG-20241209-WA0229.webp", category:"trip", caption:"School Trip 2081" },
  { id:"g58", src:"assets/images/Trip/IMG-20241209-WA0246.webp", category:"trip", caption:"School Trip 2081" },
  { id:"g59", src:"assets/images/Trip/IMG20241208135820.webp", category:"trip", caption:"School Trip 2081" },
  { id:"g60", src:"assets/images/Trip/Trip%202081.webp", category:"trip", caption:"School Trip 2081" },
  { id:"g61", src:"assets/images/Trip/Trip%20image%202081.webp", category:"trip", caption:"School Trip 2081" },
  { id:"g62", src:"assets/images/Hero%20session/1.General%20Block.webp", category:"events", caption:"Hero Session" },
  { id:"g63", src:"assets/images/Hero%20session/10.IMG20250902140101.webp", category:"events", caption:"Hero Session" },
  { id:"g64", src:"assets/images/Hero%20session/11.received_1291402895769120.webp", category:"events", caption:"Hero Session" },
  { id:"g65", src:"assets/images/Hero%20session/12.received_1779110516064862.webp", category:"events", caption:"Hero Session" },
  { id:"g66", src:"assets/images/Hero%20session/2.Technical%20Block.webp", category:"events", caption:"Hero Session" },
  { id:"g67", src:"assets/images/Hero%20session/3.cultural%20program.webp", category:"events", caption:"Hero Session" },
  { id:"g68", src:"assets/images/Hero%20session/4.Dance.webp", category:"events", caption:"Hero Session" },
  { id:"g69", src:"assets/images/Hero%20session/5..webp", category:"events", caption:"Hero Session" },
  { id:"g70", src:"assets/images/Hero%20session/6.Assembly2.webp", category:"events", caption:"Hero Session" },
  { id:"g71", src:"assets/images/Hero%20session/7.IMG20250902131356.webp", category:"events", caption:"Hero Session" },
  { id:"g72", src:"assets/images/Hero%20session/8.IMG20250902131444.webp", category:"events", caption:"Hero Session" },
  { id:"g73", src:"assets/images/Hero%20session/9.IMG20250902140059.webp", category:"events", caption:"Hero Session" }
];

async function seedGallery() {
  try { await supabase.clear('gallery'); } catch(e) {}
  await supabase.insert('gallery', galleryData);
}

function seedLocalGallery() {
  localStorage.setItem('sss_gallery', JSON.stringify(galleryData));
}

var ANNUAL_PLAN = {
  "Baisakh": [
    {"date":"15th-20th","activity":"Student admission and textbook distribution program","responsible":"Admission Committee / Class Teachers","remarks":"New session intake"},
    {"date":"From 21st","activity":"Commencement of regular classes","responsible":"All Teachers","remarks":""},
    {"date":"From 15th","activity":"Student registration and record updating","responsible":"Class Teachers","remarks":""},
    {"date":"25th","activity":"Formation/Reorganization of Nepal Junior Red Cross, Child Club, Scout, Eco Club and House Division","responsible":"ECA Coordinator","remarks":""},
    {"date":"31st","activity":"Teachers and Staff Meeting","responsible":"Head Teacher","remarks":""},
    {"date":"Last Wed & Thu","activity":"Monthly Class Test","responsible":"Subject Teachers / Exam Committee","remarks":""}
  ],
  "Jestha": [
    {"date":"1st","activity":"Felicitation for SEE graduates and teachers of Grades 5, 8, 10","responsible":"Head Teacher / Teachers","remarks":""},
    {"date":"Within 7th","activity":"Update IEMIS","responsible":"IEMIS Focal Teacher","remarks":""},
    {"date":"8th","activity":"Speech Competition (Grades 6-8 and 9-12)","responsible":"ECA Coordinator","remarks":""},
    {"date":"From 18th","activity":"Remedial classes in English, Mathematics and Science for Grades 8 and 10","responsible":"Subject Teachers","remarks":""},
    {"date":"22nd","activity":"Drawing (Grades 1-3) and Inter-house Quiz (Grades 4-12)","responsible":"ECA Coordinator","remarks":""},
    {"date":"31st","activity":"Teachers and Staff Meeting","responsible":"Head Teacher","remarks":""},
    {"date":"-","activity":"Preparation of School Improvement Plan (SIP)","responsible":"Head Teacher / SMC","remarks":""},
    {"date":"Last Wed & Thu","activity":"Monthly Class Test","responsible":"Subject Teachers / Exam Committee","remarks":""}
  ],
  "Ashadh": [
    {"date":"From 1st","activity":"Grade 11 admission and classes","responsible":"Admission Committee","remarks":""},
    {"date":"5th","activity":"Copy Writing (1-3), Nepali Dictation (4-5), English Dictation (6-12)","responsible":"Class Teachers","remarks":""},
    {"date":"12th","activity":"Open Dance Competition","responsible":"ECA Coordinator","remarks":""},
    {"date":"19th","activity":"Disaster Risk Reduction Awareness","responsible":"Class Teachers / Eco Club","remarks":""},
    {"date":"22nd-26th","activity":"First Terminal Examination","responsible":"Exam Committee","remarks":""},
    {"date":"32nd","activity":"Tree plantation, flower garden and cleanliness program","responsible":"Eco Club","remarks":""}
  ],
  "Shrawan": [
    {"date":"1st","activity":"Results, prize distribution, analysis and staff meeting","responsible":"Exam Committee / Head Teacher","remarks":""},
    {"date":"4th-20th","activity":"Annual vacation","responsible":"-","remarks":""},
    {"date":"21st-22nd","activity":"Local holiday","responsible":"-","remarks":""},
    {"date":"29th","activity":"Nepali Handwriting (1-3), English Handwriting (4-8), English Essay (9-12)","responsible":"ECA Coordinator","remarks":""},
    {"date":"31st","activity":"Staff meeting","responsible":"Head Teacher","remarks":""},
    {"date":"-","activity":"Submission of property details","responsible":"Accountant / Admin Section","remarks":""}
  ],
  "Bhadra": [
    {"date":"5th","activity":"Garden maintenance and sanitation","responsible":"Eco Club","remarks":""},
    {"date":"11th-17th","activity":"Annual celebration","responsible":"Program Committee","remarks":""},
    {"date":"23rd","activity":"Literacy Day and Essay Competition","responsible":"ECA Coordinator","remarks":""},
    {"date":"25th","activity":"Social Audit","responsible":"SMC / Accountant","remarks":""},
    {"date":"29th","activity":"Children's Day and Child Rights program","responsible":"Child Club","remarks":""},
    {"date":"Last Wed & Thu","activity":"Monthly Class Test","responsible":"Subject Teachers / Exam Committee","remarks":""},
    {"date":"31st","activity":"Staff meeting","responsible":"Head Teacher","remarks":""}
  ],
  "Ashwin": [
    {"date":"2nd","activity":"National Education Day","responsible":"Head Teacher","remarks":""},
    {"date":"9th","activity":"English Spelling Contest","responsible":"English Subject Teacher","remarks":""},
    {"date":"16th","activity":"Mathematical Race/Musical Chair","responsible":"Math Teacher / ECA Coordinator","remarks":""},
    {"date":"23rd","activity":"Compost Pit (Eco Club)","responsible":"Eco Club","remarks":""},
    {"date":"23rd","activity":"Staff meeting and Dashain greetings","responsible":"Head Teacher","remarks":""},
    {"date":"25th-31st","activity":"Dashain vacation","responsible":"-","remarks":""}
  ],
  "Kartik": [
    {"date":"1st-8th","activity":"Dashain vacation","responsible":"-","remarks":""},
    {"date":"9th-20th","activity":"Annual vacation","responsible":"-","remarks":""},
    {"date":"11th-15th","activity":"Teacher educational tour","responsible":"Tour Committee","remarks":""},
    {"date":"23rd-26th","activity":"Tihar vacation","responsible":"-","remarks":""},
    {"date":"27th","activity":"Public holiday","responsible":"-","remarks":""},
    {"date":"30th","activity":"Staff meeting","responsible":"Head Teacher","remarks":""}
  ],
  "Mangsir": [
    {"date":"4th","activity":"Inter-house athletics","responsible":"Sports Committee","remarks":""},
    {"date":"11th-23rd","activity":"Second Terminal (4-10), First Terminal (11-12)","responsible":"Exam Committee","remarks":""},
    {"date":"25th","activity":"Results and prize distribution","responsible":"Exam Committee / Head Teacher","remarks":""},
    {"date":"26th-29th","activity":"Sports Week","responsible":"Sports Committee","remarks":""},
    {"date":"29th","activity":"Staff meeting","responsible":"Head Teacher","remarks":""}
  ],
  "Poush": [
    {"date":"1st-2nd","activity":"Sports Week","responsible":"Sports Committee","remarks":""},
    {"date":"3rd-5th","activity":"President Running Shield","responsible":"Sports Committee","remarks":""},
    {"date":"9th-12th","activity":"Student educational tour","responsible":"Tour Committee","remarks":""},
    {"date":"17th","activity":"Book-Free Day","responsible":"ECA Coordinator","remarks":""},
    {"date":"28th-30th","activity":"Local holiday","responsible":"-","remarks":""},
    {"date":"30th","activity":"Inter-Basic School Speech Competition","responsible":"ECA Coordinator","remarks":""},
    {"date":"Last Wed & Thu","activity":"Monthly Class Test","responsible":"Subject Teachers / Exam Committee","remarks":""}
  ],
  "Magh": [
    {"date":"8th","activity":"Inter-Secondary School Quiz","responsible":"ECA Coordinator","remarks":""},
    {"date":"11th-21st","activity":"Pre-board (5, 8, 10) and Second Terminal (11-12)","responsible":"Exam Committee","remarks":""},
    {"date":"22nd","activity":"Results and parent interaction","responsible":"Class Teachers / Head Teacher","remarks":""},
    {"date":"Last Wed & Thu","activity":"Monthly Class Test","responsible":"Subject Teachers / Exam Committee","remarks":""},
    {"date":"29th","activity":"Textbook Quiz and staff meeting","responsible":"Subject Teachers / Head Teacher","remarks":""}
  ],
  "Falgun": [
    {"date":"4th","activity":"Inter-Basic School Solo Dance","responsible":"ECA Coordinator","remarks":""},
    {"date":"27th","activity":"SEE Exam: Compulsory English (1011)","responsible":"NEB / Exam Committee","remarks":"8:00 AM - 11:00 AM · Sanskrit/Vedavyashram: Compulsory Sanskrit Composition (1071) / Compulsory English (1011); Madrasa: Compulsory Arabic (1141) / Compulsory English (1011)"},
    {"date":"28th","activity":"SEE Exam: Compulsory Nepali (1021)","responsible":"NEB / Exam Committee","remarks":"8:00 AM - 11:00 AM · For non-Nepali speakers: one subject from the elective language subjects"},
    {"date":"30th","activity":"SEE Exam: Compulsory Mathematics (1031)","responsible":"NEB / Exam Committee","remarks":"8:00 AM - 11:00 AM · National Examination Board SEE 2083 routine"},
    {"date":"Last Wed & Thu","activity":"Monthly Class Test","responsible":"Subject Teachers / Exam Committee","remarks":""},
    {"date":"30th","activity":"Staff meeting","responsible":"Head Teacher","remarks":""}
  ],
  "Chaitra": [
    {"date":"1st-11th","activity":"Pre-board (11-12)","responsible":"Exam Committee","remarks":""},
    {"date":"1st","activity":"SEE Exam: Compulsory Science and Technology (1041)","responsible":"NEB / Exam Committee","remarks":"8:00 AM - 11:00 AM · Sanskrit/Vedavyashram: Shukla Yajurveda (1081), Samaveda (1091), Rigveda (1101), Atharvaveda (1111), Nitisastra (1121) / Compulsory Science and Technology (1041); Madrasa: Compulsory Madrasa and Islamic (1151) / Compulsory Science and Technology (1041)"},
    {"date":"2nd","activity":"SEE Exam: Compulsory Social Studies and Civic Education (1051) / Elective Mathematics (2023) / Sanskrit Language and Grammar (1131)","responsible":"NEB / Exam Committee","remarks":"8:00 AM - 11:00 AM · Vocational: Compulsory Social Studies (1051) / Elective Mathematics (2023); Sanskrit/Vedavyashram: Sanskrit Language and Grammar (1131)"},
    {"date":"3rd","activity":"SEE Exam: Elective First Paper / Vocational First Paper","responsible":"NEB / Exam Committee","remarks":"8:00 AM - 11:00 AM · General and Sanskrit/Vedavyashram: all Elective First Paper subjects; Vocational: Animal Health (4011), Industrial Agriculture and Fish Culture (4111), Data Structure and OOP Concept Using C++ (4211), Building Construction and Drawing (4311), Electrical Machine (4411), Shastriya Sangeet (4511)"},
    {"date":"4th","activity":"SEE Exam: Elective Second Paper / Vocational Second Paper","responsible":"NEB / Exam Committee","remarks":"8:00 AM - 11:00 AM · General and Sanskrit/Vedavyashram: all Elective Second Paper subjects; Vocational: Dairy Product Technology (4021), Food Crop Production (4121), Computer Hardware, Electronics Repair & Maintenance (4221), Highway Engineering (4321), Basic Electronics (4421), Nepali Lok Sangeet (4521)"},
    {"date":"5th","activity":"SEE Exam: Vocational Third Paper","responsible":"NEB / Exam Committee","remarks":"8:00 AM - 11:00 AM · Veterinary Laboratory Technology (4031), Horticulture Crop Production (4131), Database Management System (4231), Engineering Surveying (4331), Industrial Installation and Maintenance (4431), Pashchatya Sangeet (4531)"},
    {"date":"6th","activity":"SEE Exam: Vocational Fourth Paper","responsible":"NEB / Exam Committee","remarks":"8:00 AM - 11:00 AM · Aquaculture and Fisheries (4041), Floriculture and Nursery Production (4141), Digital Design & Microprocessor (4241), Estimating, Costing and Supervision (4341), Utilization of Electrical Energy (4441), Gayana (4541), Badana (4551), Nritya (4561)"},
    {"date":"15th-23rd","activity":"Annual Examination","responsible":"Exam Committee","remarks":""},
    {"date":"30th","activity":"Results, prize distribution and analysis","responsible":"Exam Committee / Head Teacher","remarks":""},
    {"date":"-","activity":"Preparation of next Annual Work Plan, Academic Calendar, Improvement and Training Plans","responsible":"Head Teacher / SMC","remarks":""}
  ]
};
var MONTH_ORDER = ['Baisakh','Jestha','Ashadh','Shrawan','Bhadra','Ashwin','Kartik','Mangsir','Poush','Magh','Falgun','Chaitra'];

/* BS 2083 public holidays / festivals (source: hamro patro — nepali.hamropatro.com) */
var BS_HOLIDAYS = {
  'Baisakh': [
    { day: 1, name: 'Nepali New Year / Biska Jatra' },
    { day: 18, name: 'Buddha Jayanti / Labour Day' }
  ],
  'Jestha': [
    { day: 14, name: 'Bakar Eid' },
    { day: 15, name: 'Republic Day' }
  ],
  'Ashadh': [
    { day: 6, name: 'Bhoto Jatra / Sithi Nakha' }
  ],
  'Shrawan': [
    { day: 1, name: 'Saune Sankranti' },
    { day: 13, name: 'Guru Purnima' },
    { day: 26, name: 'Gathamug Chahre' }
  ],
  'Bhadra': [
    { day: 12, name: 'Janai Purnima / Raksha Bandhan' },
    { day: 13, name: 'Gaijatra' },
    { day: 19, name: 'Krishna Janmashtami' },
    { day: 29, name: 'Haritalika Teej' }
  ],
  'Ashwin': [
    { day: 3, name: 'Constitution Day' },
    { day: 9, name: 'Indra Jatra' },
    { day: 18, name: 'Jitiya Parva' },
    { day: 25, name: 'Ghatasthapana (Dashain starts)' },
    { day: 31, name: 'Fulpati (Dashain)' }
  ],
  'Kartik': [
    { day: 1, name: 'Maha Ashtami' },
    { day: 2, name: 'Dashain Holiday' },
    { day: 3, name: 'Maha Nawami' },
    { day: 4, name: 'Vijaya Dashami (Dashain Tika)' },
    { day: 5, name: 'Papakunsa Ekadashi' },
    { day: 6, name: 'Dashain Holiday' },
    { day: 20, name: 'Kag Tihar' },
    { day: 22, name: 'Laxmi Puja / Kukur Tihar' },
    { day: 23, name: 'Gai Puja (Tihar)' },
    { day: 24, name: 'Govardhan Puja / Mha Puja' },
    { day: 25, name: 'Bhai Tika' },
    { day: 26, name: 'Tihar Holiday' },
    { day: 29, name: 'Chhath Parva' }
  ],
  'Mangsir': [
    { day: 8, name: 'Guru Nanak Jayanti' },
    { day: 17, name: 'Intl. Day of Disabled Persons' }
  ],
  'Poush': [
    { day: 9, name: 'Udhauli Parva / Yomari Punhi' },
    { day: 10, name: 'Christmas Day' },
    { day: 15, name: 'Tamu Lhosar' },
    { day: 27, name: 'Prithivi Jayanti' }
  ],
  'Magh': [
    { day: 1, name: 'Makar Sankranti' },
    { day: 16, name: 'Sahid Diwas' },
    { day: 24, name: 'Sonam Lhochhar' },
    { day: 28, name: 'Saraswati Puja / Basanta Panchami' }
  ],
  'Falgun': [
    { day: 7, name: 'Prajatantra Diwas' },
    { day: 22, name: 'Maha Shivaratri' },
    { day: 24, name: 'Intl. Women\'s Day' },
    { day: 25, name: 'Gyalpo Lhosar' }
  ],
  'Chaitra': [
    { day: 7, name: 'Fagu Purnima / Holi' },
    { day: 8, name: 'Fagu Purnima (Terai)' },
    { day: 23, name: 'Ghode Jatra' }
  ]
};

var BS_YEAR = 2083;
/* BS 2083 month lengths verified against hamro patro:
   Baisakh 1 = Apr 14 2026, Jestha 1 = May 15, Ashadh 1 = Jun 15, Shrawan 1 = Jul 17,
   Bhadra 1 = Aug 17, Ashwin 1 = Sep 17, Kartik 1 = Oct 18, Mangsir 1 = Nov 17,
   Poush 1 = Dec 16, Magh 1 = Jan 15 2027, Falgun 1 = Feb 13, Chaitra 1 = Mar 15. */
var BS_MONTH_DAYS = [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30];
var BS_WEEKDAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
var BS_OFFSET = -8;

function bsDateFromAd(adDate) {
  var ad = new Date(adDate);
  var adMs = ad.getTime();
  var bs2083Start = new Date('2026-04-14T00:00:00').getTime();
  var diffDays = Math.floor((adMs - bs2083Start) / 86400000);
  if (diffDays < 0) {
    var idx = -1 - diffDays;
    var m = 11;
    while (m >= 0 && idx >= BS_MONTH_DAYS[m]) { idx -= BS_MONTH_DAYS[m]; m--; }
    if (m < 0) return { year: 2081, month: 11, day: idx + 1 };
    return { year: 2082, month: m, day: BS_MONTH_DAYS[m] - idx };
  }
  var m = 0, d = diffDays;
  while (m < 12 && d >= BS_MONTH_DAYS[m]) { d -= BS_MONTH_DAYS[m]; m++; }
  if (m >= 12) return { year: 2084, month: 0, day: 1 };
  return { year: BS_YEAR, month: m, day: d + 1 };
}

function bsMonthGrid(monthIndex) {
  var startAd = new Date('2026-04-14T00:00:00');
  for (var i = 0; i < monthIndex; i++) startAd.setDate(startAd.getDate() + BS_MONTH_DAYS[i]);
  var startDay = startAd.getDay();
  var daysInMonth = BS_MONTH_DAYS[monthIndex];
  var grid = [];
  var week = [];
  var cursor = new Date(startAd);
  for (var i = 0; i < startDay; i++) week.push({ bs: 0, ad: '', dow: -1 });
  for (var d = 1; d <= daysInMonth; d++) {
    var adStr = ('0' + cursor.getDate()).slice(-2) + '/' + ('0' + (cursor.getMonth()+1)).slice(-2);
    var dow = cursor.getDay();
    week.push({ bs: d, ad: adStr, dow: dow });
    cursor.setDate(cursor.getDate() + 1);
    if (week.length === 7) { grid.push(week); week = []; }
  }
  if (week.length) { while (week.length < 7) week.push({ bs: 0, ad: '', dow: -1 }); grid.push(week); }
  return grid;
}

if (typeof window !== 'undefined') {
  var oldLoad = window.onload;
  window.onload = function () {
    if (oldLoad) oldLoad();
    setTimeout(seedData, 100);
  };
}

if (typeof module !== 'undefined') module.exports = { DataStore, NepaliDate, compressImage, fileToBase64, showToast, seedData };
