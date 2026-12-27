/** Default rules, taken from the Jan–Nov 2026 rosters and the roster maker's rules. Edit later in the console or via the bot. */
var DEFAULT_CONFIG = {
  coverage: {
    weekday_am: { R1: [1, 1], R2: [1, 2], ISO12: [1, 2], ISO3: [1, 1], FC: [1, 1] },
    weekday_am_total: [6, 7],
    weekday_pm: { R1: [1, 1], R2: [1, 1], ISO12: [1, 2], SC: [1, 1] },
    weekday_pm_total: [4, 5],
    night: [2, 3],
    weekend_day: [2, 3],
    weekend_oncall: [2, 3]
  },
  groups: {
    'A': { label: 'Consultant / no nights', night: [0, 0], weekend_oncall: [0, 0], weekend_day: [1, 2], can_night: false, can_oc: false, can_weday: true },
    'B': { label: 'Senior EP', night: [1, 2], calls_total: [3, 4], weekend_day: [1, 2], can_night: true, can_oc: false, can_weday: true, fri_night_cuts_weekend: true },
    'C': { label: 'Non-gazette junior', calls_total: [3, 4], weekend_oncall: [1, 2], can_night: true, can_oc: true, can_weday: false, fri_night_cuts_weekend: true },
    'C+': { label: 'Gazette', calls_total: [5, 6], weekend_oncall: [2, 2], fri_night_required: 1, can_night: true, can_oc: true, can_weday: false }
  },
  post_rules: {
    FC: { groups: ['A', 'B'], exclude: ['Alzamani', 'Hidayah'] },
    SC: { groups: ['C', 'C+'], exclude: [] }
  },
  print: {
    notes: [
      'All referrals external 8 AM - 3 PM will be received by first call and after 3 PM till 10 PM by second call EP',
      'Referrals after 10PM and during weekend are to the EP R1',
      'All passing over AM shift will be done at 3pm',
      'EP first and second call responsible to manage department during capacity surge'
    ],
    signatures: [
      { name: 'Dr Zuhailah Abd Ghani.', title: 'Pakar Perunding Perubatan Kecemasan' },
      { name: 'Datuk Dr Alzamani Bin Mohammad Idrose @Ghouse', title: 'Ketua Jabatan Kecemasan & Trauma' }
    ]
  },
  pm_per_week_max_nonconsultant: 1,
  pm_per_week_hard_max: 2,
  weights: { want: 60, quota: 120, fri_rule: 45, fri_required: 90, pm_week: 40, pm_then_am: 12, gap2: 8, oh_nonA: 3,
    am_extra: 2, pm_extra: 1, night_extra: 6, we_extra: 4, act_night: 25, balance: 6, pm_cap: 80 }
};

var SEED_STAFF = [
  ['Alzamani', 'A', { pm_max_month: 0, note: 'HOD' }], ['Hidayah', 'A', { pm_max_month: 0 }], ['Rao', 'A', { pm_max_month: 4 }],
  ['Umul', 'A', { pm_max_month: 1 }], ['Hafiz', 'A', { pm_max_month: 4 }], ['Shamila', 'A', { pm_max_month: 4 }],
  ['Hasnita', 'A', { pm_max_month: 4 }],
  ['Ibrahim', 'B', { pm_max_month: 2, note: 'Consultant who does nights: PM 2/52' }], ['Mawar', 'B', {}], ['Zuhailah', 'B', { admin: true, note: 'Roster maker' }],
  ['Rathini', 'B', {}], ['Khaire', 'B', {}], ['Anwar', 'B', {}], ['Hajar', 'B', {}], ['Chan', 'B', {}],
  ['Liana', 'C', { posts_only: 'ISO12,ISO3', can_weday: true, note: 'Iso only (TIMB approved)' }], ['Jessica', 'C', {}],
  ['Azman.A', 'C', {}], ['Aida', 'C', {}], ['Khairul', 'C', { admin: true }], ['Aswad', 'C', {}], ['Chong', 'C', {}],
  ['Nafisah', 'C', {}], ['Afiq', 'C', {}], ['Elise Wong', 'C', {}], ['Hasif', 'C', {}],
  ['Azizi', 'C+', {}], ['Fareena', 'C+', {}], ['Fatin', 'C+', {}], ['Syafiza', 'C+', {}], ['Gopi', 'C+', {}],
  ['Azman.S', 'C+', {}], ['Natrah', 'C+', {}]
];

/** Run once from the Apps Script editor. Safe to re-run: it only adds what is missing. */
function setup() {
  Object.keys(SHEETS).forEach(function (n) {
    var sh = sheet_(n);
    if (['Months', 'Requests', 'Rosters', 'Overrides', 'FinalRosters'].indexOf(n) >= 0) sh.getRange('A:A').setNumberFormat('@');
    if (n === 'Staff') sh.getRange('C:C').setNumberFormat('@');
  });
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TOKEN_SECRET')) props.setProperty('TOKEN_SECRET', Utilities.getUuid() + Utilities.getUuid());
  if (!props.getProperty('SOLVER_KEY')) props.setProperty('SOLVER_KEY', Utilities.getUuid().replace(/-/g, ''));
  if (!setting_('config_json', '')) setSetting_('config_json', JSON.stringify(DEFAULT_CONFIG));
  if (!setting_('github_repo', '')) setSetting_('github_repo', 'avedhkl/ep-roster');
  if (!setting_('ai_model', '')) setSetting_('ai_model', 'claude-sonnet-5-5');
  if (!readStaff_().length) {
    var rows = SEED_STAFF.map(function (s) {
      var o = s[2];
      return [s[0], s[1], String(Math.floor(1000 + Math.random() * 9000)), true, !!o.admin,
        o.pm_max_month === undefined ? '' : o.pm_max_month, o.can_weday === undefined ? '' : o.can_weday, o.posts_only || '', o.note || ''];
    });
    sheet_('Staff').getRange(2, 1, rows.length, rows[0].length).setValues(rows);
    dirty_('Staff');
  }
  Logger.log('Setup done. SOLVER_KEY (put in GitHub secret SOLVER_KEY): ' + props.getProperty('SOLVER_KEY'));
  Logger.log('Now set Script Properties ANTHROPIC_API_KEY and GITHUB_TOKEN, then Deploy > New deployment > Web app.');
}

/** Import EP requests from the old free-text request sheet tab (e.g. "Jan 2027") is not automatic — use the AI reader on the EP page instead. */
