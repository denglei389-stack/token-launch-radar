// Token Radar dashboard.
//
// Reads window.RADAR, the snapshot summary main.ts writes beside dashboard/ as
// data.js, and turns it into the ranked board: the top-three spotlight, the
// category mix, a searchable and sortable table, and a per-protocol drawer with
// the model's inputs and the protocol's farm plan. Everything on the page comes
// from data.js, so the dashboard works with no network at all.
//
// The page is built from string templates. The static shell (header, lede,
// spotlight, mix, controls) is written once; only the table panel is rebuilt
// when a filter, a sort or the tab changes, so typing in the search box never
// steals focus. One delegated listener on the board handles every click, and
// one delegated keydown handles opening a row from the keyboard. The drawer is
// a native <dialog>: while it is open, ArrowUp/ArrowDown (or k/j) move to the
// neighbouring protocol in the current sort, and a back-to-top control appears
// once the page has scrolled.
//
// The page also scores every row a second time, from the snapshot figures and
// the fitted multiple, and the drawer says whether that number agrees with the
// number board.json carries — the page's arithmetic and the board's data are
// visibly the same.
(function () {
  'use strict';

  var RADAR = window.RADAR;
  if (!RADAR) return;

  var board = document.getElementById('board');

  /* ------------------------------------------------------------ the state */

  var state = {
    q: '',
    category: 'all',
    tab: 'pre-token',
    sort: 'implied',
    dir: -1,
    selected: null,
    watchlistOnly: false
  };

  /* ---------------------------------------------------------- the numbers */

  var dollars = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0
  });

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return dollars.format(n);
  }

  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function ageText(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  function multText(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return n.toFixed(2) + 'x';
  }

  // The implied value, recomputed here from the snapshot figures with the same
  // arithmetic lib/model.ts uses: clamp the seven-day growth, scale it by the
  // model's weight, scale maturity by the age with no token, and multiply.
  function scoreAgain(row) {
    var model = RADAR.model;
    var growth = Math.min(
      model.growth_cap,
      Math.max(model.growth_floor, row.change_7d == null ? 0 : row.change_7d)
    );
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days == null ? model.unknown_age_days : row.age_days;
    var maturity =
      model.maturity_floor +
      (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) *
        model.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * row.multiple * growthMult * maturity));
  }

  /* ------------------------------------------------------------- escaping */

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ---------------------------------------------------------- the farm plan */

  // One entry per category shape. An entry matches a lower-cased category by
  // substring, tried in order, and supplies the three category-specific
  // sentences: the main action, the weekly habit and the second position. The
  // last entry has no keys, so it is the fallback for every other category.
  // The wording is the same derivation lib/model.ts writes into board.json —
  // category, chains, TVL and age decide the action, the habit, the second
  // position, the hold and every cost and time — so the drawer never disagrees
  // with the board. No protocol name is special-cased.
  var PLAYBOOK = [
    {
      keys: ['lend', 'cdp', 'collateral'],
      main: function (c) {
        return 'Supply $' + c.capital + ' of USDC to ' + c.name + ' on ' + c.chain + ' and keep the position open.';
      },
      weekly: function (c) {
        return 'Borrow $' + c.small + ' against the deposit once a week and repay it the same day, so the wallet shows both sides of ' + c.name + '.';
      },
      second: function (c) {
        return 'Open a second, smaller borrow of $' + c.small + ' on another asset in ' + c.name + ', so the wallet is not a single-asset farmer.';
      }
    },
    {
      keys: ['dex', 'yield', 'leveraged farm'],
      main: function (c) {
        return 'Provide $' + c.capital + ' of liquidity to ' + c.name + "'s main pool on " + c.chain + ' and keep the position open.';
      },
      weekly: function (c) {
        return 'Swap $' + c.small + " through " + c.name + "'s main pool once a week, alternating the direction, so the wallet keeps trading.";
      },
      second: function (c) {
        return 'Add $' + c.small + ' to a second pool on ' + c.name + ', ideally a different pair on ' + c.chain + ', so the wallet covers two markets.';
      }
    },
    {
      keys: ['bridge'],
      main: function (c) {
        return 'Bridge $' + c.capital + ' of USDC to ' + c.chain + ' through ' + c.name + ' and use the bridged funds in its app.';
      },
      weekly: function (c) {
        return 'Bridge $' + c.small + ' back and forth through ' + c.name + ' once a week, keeping the round trip small and cheap.';
      },
      second: function (c) {
        return 'Send $' + c.small + ' to a second destination chain through ' + c.name + ", so the wallet's bridging is not one-route only.";
      }
    },
    {
      keys: ['staking', 'restak'],
      main: function (c) {
        return 'Stake $' + c.capital + " of the chain's staking asset through " + c.name + ' and keep the receipt.';
      },
      weekly: function (c) {
        return 'Top up the stake by $' + c.small + ' once a week, so the position keeps growing instead of sitting still.';
      },
      second: function (c) {
        return 'Stake $' + c.small + ' of a second asset through ' + c.name + ' if it supports one, so the wallet is not single-asset.';
      }
    },
    {
      keys: ['perpetual', 'derivative'],
      main: function (c) {
        return 'Deposit $' + c.capital + ' of USDC as margin on ' + c.name + ' and open one small hedge.';
      },
      weekly: function (c) {
        return 'Close the hedge and open a fresh one of about $' + c.small + ' once a week, so the account stays active.';
      },
      second: function (c) {
        return 'Open a second small hedge of $' + c.small + ' in the opposite direction, so the account shows two-sided use.';
      }
    },
    {
      keys: ['prediction'],
      main: function (c) {
        return 'Fund $' + c.capital + ' and place one market position on ' + c.name + '.';
      },
      weekly: function (c) {
        return 'Place one small $' + c.small + ' market position a week and let it settle, rather than betting once and leaving.';
      },
      second: function (c) {
        return 'Take a second $' + c.small + ' position on a different market, so the wallet is not a one-bet farmer.';
      }
    },
    {
      keys: ['curator', 'allocator'],
      main: function (c) {
        return 'Deposit $' + c.capital + ' into a ' + c.name + ' vault on ' + c.chain + ' and keep the shares.';
      },
      weekly: function (c) {
        return 'Move $' + c.small + " between two of " + c.name + "'s vaults once a week, so the wallet shows allocation activity.";
      },
      second: function (c) {
        return 'Deposit $' + c.small + ' into a second vault with a different strategy, so the wallet shows range.';
      }
    },
    {
      keys: ['stable'],
      main: function (c) {
        return 'Mint or deposit $' + c.capital + ' of the stable asset through ' + c.name + ' on ' + c.chain + '.';
      },
      weekly: function (c) {
        return 'Mint and redeem $' + c.small + ' of the stable asset once a week, keeping both directions on the record.';
      },
      second: function (c) {
        return 'Hold $' + c.small + ' of a second stable asset through ' + c.name + ', so the wallet is not single-asset.';
      }
    },
    {
      keys: ['rwa'],
      main: function (c) {
        return 'Mint $' + c.capital + " of the protocol's yield asset on " + c.chain + ' and hold it.';
      },
      weekly: function (c) {
        return 'Claim the yield distribution once a week and re-mint it, so the position compounds on the record.';
      },
      second: function (c) {
        return 'Mint $' + c.small + ' of a second yield asset on ' + c.chain + ", so the wallet covers two of the protocol's products.";
      }
    },
    {
      keys: ['insurance'],
      main: function (c) {
        return 'Buy $' + c.capital + ' of cover from ' + c.name + ' on ' + c.chain + ' and keep the policy.';
      },
      weekly: function (c) {
        return 'Renew or extend the cover by $' + c.small + ' once a month and keep the policy current.';
      },
      second: function (c) {
        return 'Buy $' + c.small + ' of cover for a second protocol through ' + c.name + ', so the wallet shows more than one policy.';
      }
    },
    {
      keys: [],
      main: function (c) {
        return 'Deposit $' + c.capital + ' of USDC into ' + c.name + ' on ' + c.chain + ' and keep the position open.';
      },
      weekly: function (c) {
        return 'Make one qualifying action a week on ' + c.chain + ', such as a deposit, a swap or a vote, and vary it.';
      },
      second: function (c) {
        return 'Open a second position of $' + c.small + ' in a different part of ' + c.name + ' on ' + c.chain + ', so the wallet is not one-note.';
      }
    }
  ];

  function playFor(category) {
    var lower = (category || '').toLowerCase();
    for (var i = 0; i < PLAYBOOK.length; i++) {
      var entry = PLAYBOOK[i];
      for (var j = 0; j < entry.keys.length; j++) {
        if (lower.indexOf(entry.keys[j]) >= 0) return entry;
      }
    }
    return PLAYBOOK[PLAYBOOK.length - 1];
  }

  // How much capital one farm position needs, from the protocol's own TVL.
  function stakeFor(tvl) {
    if (tvl >= 5e9) return 250;
    if (tvl >= 1e9) return 150;
    if (tvl >= 1e8) return 100;
    return 50;
  }

  // How long to hold, from the protocol's age: younger protocols get a longer
  // qualifying window.
  function holdFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  // One step as one string: its action, then its cost and time, inside the
  // gate's 20 to 600 characters.
  function joinStep(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }

  // A protocol's farm plan: seven steps, each an action with a cost and a time,
  // derived from the protocol's own record (category, chains, TVL, age).
  function planFor(row) {
    var chain = row.chains && row.chains.length > 0 ? row.chains[0] : 'its main chain';
    var capital = stakeFor(row.tvl_usd);
    var small = Math.max(10, Math.round(capital / 5));
    var hold = holdFor(row.age_days);
    var play = playFor(row.category);
    var ctx = { name: row.name, chain: chain, capital: capital, small: small };
    return [
      {
        text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
        cost: 'under $3 of gas for the first transaction',
        time: '5 minutes'
      },
      {
        text: play.main(ctx),
        cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas',
        time: '15 minutes to set up'
      },
      {
        text: play.weekly(ctx),
        cost: 'about $2 of gas a week',
        time: '10 minutes a week'
      },
      {
        text: play.second(ctx),
        cost: 'about $' + small + ' of capital and about $3 of gas',
        time: '10 minutes'
      },
      {
        text: 'Hold the main position for at least ' + hold + ' days so the activity is counted in more than one snapshot.',
        cost: 'the $' + capital + ' stays in the position',
        time: hold + ' days'
      },
      {
        text: "Once a month, open the protocol's own points or rewards page and claim only from the link it publishes.",
        cost: 'no fee to check, and never pay to claim',
        time: '10 minutes a month'
      },
      {
        text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.',
        cost: 'nothing but the log',
        time: '5 minutes'
      }
    ].map(joinStep);
  }

  /* ------------------------------------------------------------ the address */

  // The board's state lives in the address hash, so a filtered view, a tab or
  // an open protocol can be linked to.
  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('w') === '1') state.watchlistOnly = true;
    if (params.get('tab')) state.tab = params.get('tab');
  }

  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.selected) params.set('p', state.selected);
    if (state.watchlistOnly) params.set('w', '1');
    if (state.tab === 'live') params.set('tab', 'live');
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  /* ------------------------------------------------- filtering and sorting */

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return RADAR.rows.filter(function (row) {
      if (state.watchlistOnly && !row.watchlist) return false;
      if (state.category !== 'all' && row.category !== state.category) return false;
      if (!q) return true;
      var hay = [row.name, row.slug, row.category, (row.chains || []).join(' ')]
        .join(' ')
        .toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  var SORTERS = {
    name: function (row) { return row.name.toLowerCase(); },
    tvl: function (row) { return row.tvl_usd; },
    growth: function (row) { return row.change_7d === null ? -Infinity : row.change_7d; },
    age: function (row) { return row.age_days === null ? Infinity : row.age_days; },
    implied: function (row) { return row.implied_value_usd; }
  };

  function orderedRows(list) {
    var key = SORTERS[state.sort] || SORTERS.implied;
    return list.slice().sort(function (a, b) {
      var av = key(a);
      var bv = key(b);
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  /* ------------------------------------------------------------ the pieces */

  function chainLabel(row, max) {
    if (!row.chains || !row.chains.length) return 'an unnamed chain';
    return row.chains.slice(0, max || 2).join(', ');
  }

  function badge(row) {
    return row.watchlist
      ? '<span class="badge">watchlist</span>'
      : '<span class="badge early">early</span>';
  }

  function factHTML(label, value) {
    return '<div class="fact"><span>' + label + '</span><b>' + esc(value) + '</b></div>';
  }

  function headerHTML() {
    return '<header class="top">' +
      '<div class="brand"><span class="mark"></span><span class="brand-name">Token Radar</span></div>' +
      '<div class="top-meta">' +
        '<span>Snapshot ' + esc(RADAR.as_of) + '</span>' +
        '<span>DefiLlama protocol index</span>' +
        '<span>' + esc(RADAR.model_version) + ' model</span>' +
      '</div>' +
    '</header>';
  }

  function ledeHTML() {
    return '<section class="lede"><div>' +
      '<h1>' + RADAR.watchlist_size + ' watchlist protocols, ranked by implied value</h1>' +
      '<p>The watchlist is the floor: every protocol with at least $' + Math.round(RADAR.floor_usd / 1e6) + 'M of TVL and no token on record. ' +
      'The early radar adds ' + RADAR.early_size + ' pre-token protocols below that floor, every rankable one the snapshot carries. ' +
      'Implied value is a model, not a promise.</p></div>' +
      '<div class="facts">' +
        factHTML('Watchlist covered', RADAR.watchlist_size + ' / ' + RADAR.watchlist_size) +
        factHTML('Pre-token rows scored', String(RADAR.board_size)) +
        factHTML('Early rows below the floor', String(RADAR.early_size)) +
        factHTML('Live-token protocols set aside', String(RADAR.live_size)) +
      '</div></section>';
  }

  function spotlightHTML() {
    var cards = RADAR.rows.slice(0, 3).map(function (row) {
      return '<button type="button" class="spot" data-act="open" data-slug="' + esc(row.slug) + '">' +
        '<span class="spot-rank">Rank ' + row.rank + '</span>' +
        '<span class="spot-name">' + esc(row.name) + '</span>' +
        '<span class="spot-sub">' + esc(row.category || 'Other') + ' on ' + esc(row.chains && row.chains.length ? row.chains[0] : 'an unnamed chain') + '</span>' +
        '<span class="spot-value">' + money(row.implied_value_usd) + ' implied</span>' +
        '<span class="spot-tvl">' + money(row.tvl_usd) + ' TVL at ' + multText(row.multiple) + '</span>' +
      '</button>';
    }).join('');
    return '<section class="spotlight" aria-label="Top three by implied value">' + cards + '</section>';
  }

  function mixHTML() {
    var counts = {};
    RADAR.rows.forEach(function (row) {
      var c = row.category || 'Other';
      counts[c] = (counts[c] || 0) + 1;
    });
    var top = Object.keys(counts)
      .map(function (c) { return { name: c, n: counts[c] }; })
      .sort(function (a, b) { return b.n - a.n; })
      .slice(0, 6);
    var max = top.length ? top[0].n : 1;
    var rows = top.map(function (c) {
      return '<div class="mix-row">' +
        '<span class="mix-name">' + esc(c.name) + '</span>' +
        '<div class="mix-track" aria-hidden="true"><i style="width:' + Math.max(4, Math.round((c.n / max) * 100)) + '%"></i></div>' +
        '<span class="mix-count">' + c.n + '</span>' +
      '</div>';
    }).join('');
    return '<section class="mix" aria-label="Board by category"><h3>Where the board sits, by category</h3>' + rows + '</section>';
  }

  function controlsHTML() {
    var categories = Array.from(
      new Set(RADAR.rows.map(function (row) { return row.category || 'Other'; }))
    ).sort();
    var options = '<option value="all">All categories</option>' + categories.map(function (c) {
      return '<option value="' + esc(c) + '"' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    return '<div class="controls">' +
      '<div class="field"><label for="q">Search</label>' +
        '<input type="search" id="q" placeholder="Search name, category or chain" value="' + esc(state.q) + '" aria-label="Search the board"></div>' +
      '<div class="field"><label for="category">Category</label>' +
        '<select id="category" aria-label="Filter by category">' + options + '</select></div>' +
      '<div class="field"><span class="sub">Scope</span>' +
        '<button type="button" class="toggle" data-act="watchlist" aria-pressed="' + (state.watchlistOnly ? 'true' : 'false') + '">Watchlist only</button></div>' +
      '<div class="field"><span class="sub">Token status</span><div class="tabs">' +
        '<button type="button" data-act="tab" data-tab="pre-token" aria-pressed="' + (state.tab === 'pre-token' ? 'true' : 'false') + '">Pre-token</button>' +
        '<button type="button" data-act="tab" data-tab="live" aria-pressed="' + (state.tab === 'live' ? 'true' : 'false') + '">Live token</button>' +
      '</div></div>' +
      '<span class="count" id="count-slot"></span>' +
    '</div>';
  }

  function sortHeadHTML(key, label) {
    var active = state.sort === key;
    var arrow = active
      ? '<span aria-hidden="true">' + (state.dir < 0 ? ' v' : ' ^') + '</span>'
      : '';
    return '<th scope="col"><button type="button" data-act="sort" data-key="' + key + '">' + label + arrow + '</button></th>';
  }

  function boardHTML() {
    var list = orderedRows(visibleRows());
    if (!list.length) {
      return '<div class="panel"><div class="empty">' +
        '<h2>No protocol matches that filter</h2>' +
        '<p>Clear the search or pick another category to see the board again.</p>' +
        '<button class="button primary" type="button" data-act="clear">Clear filters</button>' +
      '</div></div>';
    }
    var max = list[0].implied_value_usd || 1;
    var body = list.map(function (row) {
      var growth = row.change_7d === null ? 'n/a' : pct(row.change_7d);
      var growthClass = row.change_7d === null ? '' : row.change_7d >= 0 ? 'pos' : 'neg';
      return '<tr data-act="open" data-slug="' + esc(row.slug) + '" data-selected="' + (state.selected === row.slug ? 'true' : 'false') + '" tabindex="0">' +
        '<td class="num">' + row.rank + '</td>' +
        '<td><div class="name"><b>' + esc(row.name) + '</b>' +
          '<span class="sub">' + esc(row.category || 'Other') + ' on ' + esc(chainLabel(row, 2)) + '</span>' +
          '<span class="row-tags">' + badge(row) + '</span></div></td>' +
        '<td class="num">' + money(row.tvl_usd) + '</td>' +
        '<td class="num ' + growthClass + '">' + growth + '</td>' +
        '<td class="num">' + ageText(row.age_days) + '</td>' +
        '<td><div class="implied">' +
          '<div class="bar" aria-hidden="true"><i style="width:' + Math.max(3, Math.round((row.implied_value_usd / max) * 100)) + '%"></i></div>' +
          '<span class="num">' + money(row.implied_value_usd) + '</span>' +
        '</div></td>' +
        '<td><span class="status">no token</span></td>' +
      '</tr>';
    }).join('');
    return '<div class="panel"><div class="table-wrap"><table>' +
      '<caption class="sub">Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.</caption>' +
      '<thead><tr>' +
        sortHeadHTML('implied', 'Rank') +
        sortHeadHTML('name', 'Protocol') +
        sortHeadHTML('tvl', 'TVL') +
        sortHeadHTML('growth', '7d') +
        sortHeadHTML('age', 'Age') +
        sortHeadHTML('implied', 'Implied value') +
        '<th scope="col">Token</th>' +
      '</tr></thead><tbody>' + body + '</tbody></table></div></div>';
  }

  function liveHTML() {
    var body = RADAR.live.map(function (row) {
      var growthClass = row.change_7d !== null && row.change_7d >= 0 ? 'pos' : 'neg';
      return '<tr>' +
        '<td class="num">live</td>' +
        '<td><div class="name"><b>' + esc(row.name) + '</b>' +
          '<span class="sub">' + esc(row.category || 'Other') + ' on ' + esc(chainLabel(row, 2)) + '</span></div></td>' +
        '<td class="num">' + money(row.tvl_usd) + '</td>' +
        '<td class="num ' + growthClass + '">' + pct(row.change_7d) + '</td>' +
        '<td class="num">' + money(row.mcap_usd) + '</td>' +
        '<td><span class="status">already trades</span></td>' +
      '</tr>';
    }).join('');
    return '<div class="panel"><div class="table-wrap"><table>' +
      '<caption class="sub">Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.</caption>' +
      '<thead><tr><th scope="col">Status</th><th scope="col">Protocol</th><th scope="col">TVL</th><th scope="col">7d</th><th scope="col">Market cap</th><th scope="col">Token</th></tr></thead>' +
      '<tbody>' + body + '</tbody></table></div></div>';
  }

  function modelHTML() {
    var m = RADAR.model;
    var cats = Object.keys(RADAR.multiples)
      .map(function (c) {
        return {
          name: c,
          fit: RADAR.multiples[c],
          n: RADAR.rows.filter(function (row) { return (row.category || 'Other') === c; }).length
        };
      })
      .sort(function (a, b) { return b.n - a.n; })
      .slice(0, 8);
    var rows = cats.map(function (c) {
      return '<tr><td>' + esc(c.name) + '</td>' +
        '<td class="num">' + c.n + '</td>' +
        '<td class="num">' + multText(c.fit.multiple) + '</td>' +
        '<td class="num">' + c.fit.peer_n + '</td>' +
        '<td class="num">' + multText(c.fit.peer_median) + '</td></tr>';
    }).join('');
    return '<section class="panel model">' +
      '<h2>How implied value is computed</h2>' +
      '<p class="sub">Every row is scored by one function of the snapshot figures. The multiple is fitted, not picked: for each category, the median market cap per dollar of TVL among the protocols in that category that already trade, with each peer capped at $1 of market cap per $1 of TVL so one loud token cannot set a category price, then shrunk toward the whole market median of ' + multText(RADAR.global_multiple) + ' when a category has few trading peers, and clamped to ' + m.multiple_floor + '–' + m.multiple_cap + '. No protocol name is special-cased, and no row is hand-picked.</p>' +
      '<div class="formula">' +
        'implied = round( tvl_usd x fitted_multiple(category) x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') )\n' +
        'fitted_multiple(category) = clamp( (n x median(min(mcap_usd / tvl_usd, ' + m.ratio_cap.toFixed(2) + ')) + ' + m.shrinkage_k + ' x ' + RADAR.global_multiple.toFixed(2) + ') / (n + ' + m.shrinkage_k + '), ' + m.multiple_floor + ', ' + m.multiple_cap + ' )' +
      '</div>' +
      '<table class="multiples"><thead><tr>' +
        '<th scope="col">Category</th><th scope="col">Rows</th><th scope="col">Fitted multiple</th><th scope="col">Trading peers</th><th scope="col">Peer median</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>' +
      '<p class="sub">TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. The early radar is every rankable pre-token protocol below the watchlist floor, and the watchlist rule keeps wrapped, staked and bridged products of tokens that already trade off the board. The live-token protocols are set aside with their market caps shown.</p>' +
    '</section>';
  }

  /* ----------------------------------------------------------- the drawer */

  var dialog = document.createElement('dialog');
  dialog.className = 'detail';
  dialog.id = 'detail';
  dialog.setAttribute('aria-labelledby', 'detail-title');
  var lastFocus = null;

  function eqRow(label, value) {
    return '<div><span>' + label + '</span><b class="num">' + esc(value) + '</b></div>';
  }

  function detailHTML(row) {
    var steps = planFor(row);
    var again = scoreAgain(row);
    var peerNote = row.peer_n > 0
      ? 'Tokened peers in ' + (row.category || 'Other') + ' trade at a median ' + multText(row.peer_median) + ' of TVL (' + row.peer_n + ' peer' + (row.peer_n === 1 ? '' : 's') + '); shrunk toward the market median of ' + multText(RADAR.global_multiple) + ', this row uses ' + multText(row.multiple) + '.'
      : 'No tokened peer in ' + (row.category || 'Other') + ' carries a market cap, so this row uses the market median of ' + multText(RADAR.global_multiple) + '.';
    var checkNote = 'Model ' + RADAR.model_version + ': the same function scores every protocol. The page recomputes this row as ' + money(again) +
      (again === row.implied_value_usd
        ? ', the same number board.json carries.'
        : ', which differs from the board: the data would be stale.') +
      ' This is an estimate, not a price.';
    var stepItems = steps.map(function (s) {
      var at = s.indexOf(' Cost: ');
      var action = at >= 0 ? s.slice(0, at) : s;
      var tail = at >= 0 ? s.slice(at + 1) : '';
      return '<li><b>' + esc(action) + '</b><span class="cost">' + esc(tail) + '</span></li>';
    }).join('');
    return '<div class="detail-head"><div>' +
        '<span class="brand-name">Rank ' + row.rank + ' of ' + RADAR.board_size + (row.watchlist ? ' · watchlist' : ' · early') + '</span>' +
        '<h2 id="detail-title">' + esc(row.name) + '</h2>' +
        '<p class="sub">' + esc(row.category || 'Other') + ' on ' + esc(row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + '</p>' +
      '</div>' +
      '<button class="close" type="button" aria-label="Close details" data-act="close">Close</button></div>' +
      '<section class="detail-section"><h3>Implied value</h3>' +
        '<div class="equation">' +
          eqRow('TVL', money(row.tvl_usd)) +
          eqRow('Fitted multiple', multText(row.multiple)) +
          eqRow('Seven-day growth', pct(row.change_7d)) +
          eqRow('Age with no token', ageText(row.age_days)) +
          eqRow('Growth multiplier', String(row.growth_multiplier)) +
          eqRow('Maturity multiplier', String(row.maturity_multiplier)) +
          eqRow('Implied value', money(row.implied_value_usd)) +
        '</div>' +
        '<p class="sub">' + esc(peerNote) + '</p>' +
        '<p class="sub">' + esc(checkNote) + '</p>' +
      '</section>' +
      '<section class="detail-section"><h3>Farm plan</h3><ol class="steps">' + stepItems + '</ol></section>';
  }

  function markSelected() {
    var rows = board.querySelectorAll('tr[data-slug]');
    for (var i = 0; i < rows.length; i++) {
      rows[i].setAttribute(
        'data-selected',
        rows[i].getAttribute('data-slug') === state.selected ? 'true' : 'false'
      );
    }
  }

  function openDetail(slug) {
    var row = null;
    for (var i = 0; i < RADAR.rows.length; i++) {
      if (RADAR.rows[i].slug === slug) { row = RADAR.rows[i]; break; }
    }
    if (!row) return;
    state.selected = slug;
    writeHash();
    lastFocus = document.activeElement;
    dialog.innerHTML = detailHTML(row);
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    markSelected();
    var closeBtn = dialog.querySelector('.close');
    if (closeBtn) closeBtn.focus();
  }

  function onDetailClosed() {
    state.selected = null;
    writeHash();
    markSelected();
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  }

  function closeDetail() {
    if (typeof dialog.showModal === 'function') {
      if (dialog.open) dialog.close();
    } else if (dialog.hasAttribute('open')) {
      dialog.removeAttribute('open');
      onDetailClosed();
    }
  }

  // Step to the neighbouring protocol in the current sort while the drawer is
  // open, so the keyboard can walk the board without closing the drawer.
  function stepDetail(step) {
    if (!state.selected) return;
    var list = orderedRows(visibleRows());
    var at = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].slug === state.selected) { at = i; break; }
    }
    if (at < 0) return;
    var next = list[at + step];
    if (next) openDetail(next.slug);
  }

  dialog.addEventListener('close', onDetailClosed);

  dialog.addEventListener('click', function (e) {
    var target = e.target.closest ? e.target.closest('[data-act="close"]') : null;
    if (target) closeDetail();
  });

  dialog.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); stepDetail(1); }
    else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); stepDetail(-1); }
  });

  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });

  /* --------------------------------------------------------- the back link */

  var toTop = document.createElement('button');
  toTop.type = 'button';
  toTop.className = 'to-top';
  toTop.setAttribute('aria-label', 'Back to top');
  toTop.textContent = '↑ Top';
  document.body.appendChild(toTop);

  window.addEventListener('scroll', function () {
    toTop.setAttribute('data-visible', window.scrollY > 600 ? 'true' : 'false');
  }, { passive: true });

  toTop.addEventListener('click', function () {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  /* --------------------------------------------------- building the board */

  function refreshPanel() {
    var slot = document.getElementById('panel-slot');
    if (slot) slot.innerHTML = state.tab === 'pre-token' ? boardHTML() : liveHTML();
    var modelSlot = document.getElementById('model-slot');
    if (modelSlot) modelSlot.innerHTML = state.tab === 'pre-token' ? modelHTML() : '';
    var count = document.getElementById('count-slot');
    if (count) {
      count.textContent = state.tab === 'pre-token'
        ? visibleRows().length + ' rows shown'
        : RADAR.live.length + ' live-token protocols';
    }
    var watch = board.querySelector('[data-act="watchlist"]');
    if (watch) watch.setAttribute('aria-pressed', state.watchlistOnly ? 'true' : 'false');
    var tabs = board.querySelectorAll('[data-act="tab"]');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].setAttribute(
        'aria-pressed',
        tabs[i].getAttribute('data-tab') === state.tab ? 'true' : 'false'
      );
    }
  }

  function mount() {
    board.innerHTML =
      '<div class="shell">' +
        headerHTML() +
        ledeHTML() +
        spotlightHTML() +
        mixHTML() +
        controlsHTML() +
        '<div id="panel-slot"></div><div id="model-slot"></div>' +
      '</div>';
    board.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) document.body.appendChild(dialog);
    refreshPanel();
    if (state.selected) openDetail(state.selected);
  }

  /* -------------------------------------------------------------- the wiring */

  // Every click on the board is one delegated handler: opening a protocol,
  // sorting a column, switching tabs, toggling the watchlist, clearing the
  // filters. The drawer has its own handler for its close button.
  board.addEventListener('click', function (e) {
    var target = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!target) return;
    var act = target.getAttribute('data-act');
    if (act === 'open') {
      openDetail(target.getAttribute('data-slug'));
    } else if (act === 'sort') {
      var key = target.getAttribute('data-key');
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = -1; }
      refreshPanel();
    } else if (act === 'clear') {
      state.q = '';
      state.category = 'all';
      state.watchlistOnly = false;
      writeHash();
      var q = document.getElementById('q');
      if (q) q.value = '';
      var cat = document.getElementById('category');
      if (cat) cat.value = 'all';
      refreshPanel();
    } else if (act === 'tab') {
      state.tab = target.getAttribute('data-tab');
      writeHash();
      refreshPanel();
    } else if (act === 'watchlist') {
      state.watchlistOnly = !state.watchlistOnly;
      writeHash();
      refreshPanel();
    }
  });

  board.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var target = e.target.closest ? e.target.closest('[data-act="open"]') : null;
    if (!target) return;
    e.preventDefault();
    openDetail(target.getAttribute('data-slug'));
  });

  // Search and the category filter rebuild only the table panel, so the input
  // that is being typed in is never destroyed mid-word.
  board.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'q') {
      state.q = e.target.value;
      writeHash();
      refreshPanel();
    }
  });

  board.addEventListener('change', function (e) {
    if (e.target && e.target.id === 'category') {
      state.category = e.target.value;
      writeHash();
      refreshPanel();
    }
  });

  readHash();
  mount();
})();
