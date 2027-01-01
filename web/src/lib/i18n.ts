import type { Locale } from "./types";

export const DICTIONARY = {
  en: {
    app_title: "d-Rift",
    app_subtitle: "2026 Pro LoL Macro Scouting & Hard Fearless Intelligence",
    // Primary Navigation + Methodology Drawer (V6 Prep -> Plan -> Draft + Proof + Deep Analysis)
    nav_home: "Prep",
    nav_prep: "Prep",
    nav_plan: "Fearless Bo5",
    nav_draft: "Live Draft",
    nav_proof: "Proof",
    nav_deep_analysis: "Deep Analysis",
    nav_scouting: "Team Scouting",
    nav_players: "Player Lab",
    nav_planner: "Bo5 Planner",
    nav_cockpit: "Live Draft",
    nav_methodology: "Backtest & Proof",
    nav_demo_btn: "Demo",
    prep_value_tagline:
      "60-second Fearless Bo5 prep: opponent brief, series plan, and a live draft assistant predicting 58.57% of pro moves — backed by 1,697 official GRID matches.",
    prep_gameplan_title: "60-Second Game Plan",
    prep_gameplan_sub: "5 verified calls computed directly from official GRID match telemetry — click any evidence chip for its breakdown.",
    prep_cta_plan: "Plan Bo5 Series",
    prep_cta_draft: "Start Live Draft",
    prep_cta_copy: "Copy Brief",
    prep_cta_print: "Print Stage Sheet",
    prep_self_scout_btn: "Scout Our Weaknesses",
    prep_note_placeholder: "Add a coach prep note for this matchup (carries to Stage Sheet)...",
    prep_add_note: "Save Note",
    prep_deep_tools_title: "Quick Launch & Recent Official Pro Drafts",
    draft_pregame_est_label: "Pre-game est. (Elo + side)",
    draft_enemy_next_title: "Enemy Next Move",
    draft_enemy_next_proof_note: "58.57% Top-5 on 2026 pro moves",
    draft_fearless_pressure_title: "Fearless Pressure",
    draft_model_details_toggle: "Model factor details",
    draft_deep_intel_accordion: "Deep Tactical Intel",
    proof_hero_sub: "Captured more than half of all 2026 pro draft moves inside our Top-5 predictions.",
    proof_replay_title: "Replay a Real 2026 Pro Match",
    proof_replay_sub: "Watch d-Rift predict every ban & pick causally (~1.2s per turn) against real LCS Playoff stage reality.",
    proof_ai_top5_label: "AI Predicted Top 5",
    proof_actual_move_label: "Actual Stage Move",
    proof_play_btn: "Play Match",
    proof_pause_btn: "Pause",
    proof_honest_win_title: "Why Win Probability Is Context, Not the Headline",
    proof_funnel_title: "GRID Data Hygiene Funnel",
    // Home Command Center
    home_eyebrow: "2026 Season 16 · 1,697 Official Pro Matches · 44 Teams · 220 Pro Starters",
    home_headline: "Pro LoL Scouting & Fearless Draft Command Center",
    home_subhead:
      "Select a matchup below or jump directly into Team Macro, Lane-by-Lane Player Analytics, Bo5 Series Budgeting, or Live Backtest-Parity Draft Simulation.",
    home_featured_matchups: "Quick Matchups",
    home_card_scouting_desc:
      "7-scenario team telemetry, 6-Dimension Coach DNA, 4-phase Draft Flow, and Season 16 Summoner's Rift Telestrator.",
    home_card_players_desc:
      "5-lane Head-to-Head player battles, 220+ pro profiles (GD@14m, Control Wards, Solo Kills, Vision/m), and searchable Counter & 2v2 Matrix.",
    home_card_planner_desc:
      "Budget 5 games of unique champions per lane before stepping on stage with Hard Fearless conflict, meta-cliff & ban-risk linting.",
    home_card_cockpit_desc:
      "20-turn 2026 First-Selection & Hard Fearless simulator running exact Python=TS backtested policy weights and a live 20-turn Pro Replay Scrubber.",
    home_top_teams: "2026 Top Tier-1 Pro Teams (Elo)",
    home_patch_meta: "Tier-1 2026 Patch Priority Champions",
    home_fs_pulse: "2026 First Selection & Model Proof",
    home_h2h_snapshot: "Direct Head-to-Head Matchup History",
    copy_coach_brief: "Copy Coach Prep Brief",
    coach_brief_copied: "Executive Coach Brief copied to clipboard",
    switch_team_btn: "Switch Team",
    team_switcher_title: "Select Pro Team",
    // Player Intelligence Lab
    player_lab_title: "Player, Lane & Matchup Intelligence Lab",
    player_lab_subtitle:
      "Compare every lane head-to-head with role-normalized pro metrics, inspect 220+ starters across LCS, LEC & LCK, or query the Champion Counter & 2v2 Matrix.",
    player_mode_h2h: "5-Lane Head-to-Head",
    player_mode_directory: "Global Player Directory",
    player_mode_matrix: "Counter & 2v2 Matrix",
    contested_picks_heading: "Contested Shared Champions (Both Laners Play)",
    no_contested_picks: "No shared 2+ game comfort overlap in this lane.",
    role_baseline_note: "Dashed ring (50) = Tier-1 Pro Average for this exact role · hover for real units",
    search_players_placeholder: "Search player, team, or champ...",
    sort_by_label: "Sort",
    tier1_only_label: "Tier-1 Only",
    metric_gd14: "GD@14m",
    metric_xpd14: "XPD@14m",
    metric_gpm: "GPM",
    metric_gold_pct: "Gold %",
    metric_csm: "CS / Min",
    metric_ctrl_wards: "Ctrl Wards/game",
    metric_wards_cleared: "Wards Clr/m",
    metric_solo_kills: "Solo K / D",
    metric_early_deaths: "Early Deaths (0–14m)",
    metric_first_scuttle: "2:55 Scuttle %",
    metric_kp: "KP %",
    metric_kda: "KDA",
    metric_vis_m: "Vision / m",
    metric_fwd_pct: "Forward %",
    metric_fb_part: "FB Part.",
    metric_p1_blind: "Blind Pick %",
    metric_p2_counter: "Counter Pick %",
    matrix_search_placeholder: "Search champion (e.g. Orianna, K'Sante)...",
    matrix_best_counters: "Best Lane Counters vs",
    matrix_countered_by: "Struggles Against (Countered By)",
    matrix_best_duos: "Top 2v2 Co-Pick Synergies",
    open_full_dossier: "Inspect Player Profile",
    back_to_directory: "Back to Directory",
    // Global Controls
    our_team: "Our Team",
    opponent: "Opponent",
    swap_teams: "Swap Teams",
    search_teams: "Filter teams, leagues, or coaches...",
    active_patch_scope: "Patch Window",
    era_2026_active: "2026 Active",
    era_all_time: "2025–2026 All",
    mode_single_team: "Single Team",
    mode_head_to_head: "vs Opponent",
    scout_as_opponent: "Set as Opponent & Compare",
    simulate_in_cockpit: "Open in Live Draft",
    open_bo5_planner: "Plan Bo5 Series",
    print_stage_sheet: "Stage Sheet",
    copy_scenario_link: "Share",
    copied: "Copied",
    loading_team: "Loading team scouting dossier...",
    // Scouting Sub-Tabs (5 clean tabs)
    tab_overview: "Overview & Matchup",
    tab_draft_flow: "Draft Flow & Bans",
    tab_picks_roster: "Picks & Roster",
    tab_comps_duos: "Comps & 2v2 Duos",
    tab_rift_macro: "Rift Macro (0–14m)",
    // Scenarios
    scen_all: "All Games",
    scen_blue: "Blue Side",
    scen_red: "Red Side",
    scen_fp: "1st Pick (FP)",
    scen_sp: "2nd Pick (SP)",
    scen_red_fp: "Red + FP (2026)",
    scen_fearless: "Fearless Game 3–5",
    // Overview & Matchup KPIs
    win_rate: "Win Rate",
    avg_gd14: "Avg GD@14m",
    vision_per_min: "Vision / Min",
    first_turret: "First Turret",
    first_blood: "First Blood",
    first_grubs: "Voidgrubs Control (8:00)",
    first_dragon: "First Dragon",
    dragon_soul: "Dragon Soul",
    avg_game_time: "Avg Duration",
    forward_pct: "Forward %",
    // Coach DNA
    coach_dna_heading: "Coaching Staff & Draft DNA",
    verified_regime: "Verified Coaching Staff",
    stage_derived_regime: "Stage-Derived Split Profile",
    p1_target_ban: "Phase-1 Target Ban",
    p1_meta_ban: "Phase-1 Patch OP Ban",
    p2_role_pinch: "Phase-2 Open-Role Pinch",
    first_selection_pref: "Post-Loss 1st-Pick Retention",
    comfort_pick_share: "Player Comfort Priority",
    g3_pivot_rate: "Game 3–5 Comp Pivot",
    no_post_loss_2026: "No 2026 post-loss games",
    vs_league: "League Avg",
    // Head-to-Head Insights
    how_to_win_heading: "Priority Denials & Fearless Pinches",
    self_scout_heading: "Target-Ban Protection (Excess vs Global OP)",
    when_burned_fallback: "When Burned / Banned Fallback",
    tells_heading: "Evidence-Graded Draft & Macro Tells",
    wr_drop_denied: "WR drop when denied",
    banned_against_rate: "Banned vs team",
    excess_vs_meta: "excess vs meta",
    grade_strong: "Strong Evidence",
    grade_moderate: "Moderate Evidence",
    grade_suggestive: "Suggestive",
    grade_low_sample: "Low Sample",
    click_for_evidence: "Click for the evidence breakdown",
    // Roster & Subs
    active_roster_heading: "Active Starting 5 & Fearless Runway",
    active_subs_heading: "Active Split Substitutes",
    former_roster_heading: "Prior-Season Departed Roster (Read-Only Archive)",
    swap_sub: "Swap Active Sub",
    starter_tag: "Starter",
    sub_tag: "Sub",
    former_tag: "Former",
    comfort_ge3: "Comfort (3+ games)",
    hot_form: "Hot Form",
    pocket_flex: "Pocket Flex",
    flex_matrix_heading: "Meta vs. Roster Flex Verification",
    fake_flex_label: "Fake Flex (Single-Role)",
    verified_flex_label: "Verified Roster Flex",
    surprise_flex_label: "Pocket / Surprise Flex",
    // Draft Flow & Bans
    phase1_bans_heading: "Phase-1 Bans (B1–B3)",
    phase1_picks_heading: "Phase-1 Picks (FP1 / SP1–2 / FP2–3 / SP3)",
    phase2_bans_heading: "Phase-2 Pinch Bans (B4–B5)",
    phase2_picks_heading: "Phase-2 Closing & SP5 Counters",
    bans_by_team: "Banned By Team",
    bans_against_team: "Banned Against Team",
    opening_turn: "Opening Turn",
    followup_turn: "Follow-Up Turn",
    closing_turn: "Phase-2 / SP5 Closing",
    side_order_matrix_heading: "2026 First Selection Matrix (Side × Pick Order)",
    series_progression_heading: "Bo3/Bo5 Series Game Progression",
    event_record_heading: "Record by Tournament",
    // Comps & Duos
    archetype_dist_heading: "Composition Archetype Win Rates",
    mid_jungle_duos: "Mid + Jungle 2v2 Cores",
    bot_support_duos: "Bot + Support 2v2 Cores",
    archetype_profile_heading: "Record by Draft Archetype",
    // Rift Macro Telestrator (2026 Season 16 Timers!)
    rift_macro_heading: "Summoner's Rift Telestrator (0–14m · Season 16)",
    season16_timer_strip: "Season 16 Timers · 0:55 Camps · 2:55 Scuttle · 5:00 Drake · 8:00 Voidgrubs · 15:00 Herald · 20:00 Baron · Permanent Plates (11–15m decay)",
    layer_heatmap: "Early Kill Density",
    layer_ganks: "2D Jungle Path (0:55–3:30)",
    layer_plates: "Outer Plates (0–14m)",
    layer_objectives: "8:00 Grubs / Drake",
    jungle_start_top: "Top-Quadrant Start",
    first_grubs_rate: "Voidgrubs Control (8:00)",
    first_dragon_rate: "First Dragon",
    lane_swap_rate: "Early Lane-Swap",
    plate_distribution: "0–14m Outer Turret Plates",
    first_gank_distribution: "First Gank Target (1:45–7:00)",
    warding_discipline_heading: "Warding & Vision Control (GRID Telemetry)",
    baron_closeout_heading: "Baron Power Play & Lead Conversion",
    duo_synergy_network_heading: "2-Player Kill-Assist Synergy Network",
    fearless_shift_heading: "Fearless Draft Adaptation (Game 1–2 vs Game 3–5)",
    h2h_history_heading: "Head-to-Head Matchup History",
    exec_coach_brief_btn: "Executive Coach Brief",
    scope_all_games: "Active Era",
    scope_scenario_synced: "Scenario-Synced",
    tournament_calib_heading: "Active Tournament Drift",
    insufficient_gank_data: "Insufficient sample",
    // Bo5 Series Planner
    planner_title: "Bo5 Hard Fearless Series Blueprint",
    planner_subtitle:
      "Budget 5 games of unique champions per lane before stepping on stage — with live Fearless conflict, meta-cliff & opponent ban-risk linting.",
    autofill_comfort_first: "Auto-Fill: Comfort First",
    autofill_save_g45: "Auto-Fill: Save Comfort for Game 4–5",
    clear_series_plan: "Clear Plan",
    linter_heading: "Fearless Draft Linter",
    linter_clean: "0 conflicts — all planned champions are Hard Fearless legal across Games 1–5.",
    linter_duplicate_err: "Duplicate Fearless Burn",
    linter_ban_risk_warn: "High Enemy Phase-1 Ban Risk",
    linter_shallow_warn: "Shallow Comfort Pool Warning",
    swap_safe_alt: "Swap Alternative",
    launch_game_draft: "Launch in Live Draft",
    enemy_pool_cliff_heading: "Opponent Fearless Pool Cliff (Games 1 → 5)",
    meta_role_cliff_heading: "Remaining Tier-1 Meta Champions per Role (Games 1 → 5)",
    unique_champions_budgeted: "Champions Budgeted",
    replay_scrubber_title: "20-Turn Pro Replay Scrubber",
    blueprint_checklist_title: "Bo5 Blueprint Checklist",
    clear_slot_btn: "Clear Slot",
    series_complete_badge: "Bo5 Game 5 Complete — Reset to Start New Series",
    // Live Fearless Draft Cockpit
    game_label: "Game",
    map_side_label: "Map",
    pick_order_label: "Order",
    blue_side: "Blue Side",
    red_side: "Red Side",
    first_pick: "1st Pick (FP)",
    second_pick: "2nd Pick (SP)",
    fearless_vault: "Hard Fearless Vault",
    no_burned_yet: "Game 1 — Prior-game locks appear here (all 173 open)",
    search_placeholder: "Search...",
    undo_btn: "Undo",
    reset_game_btn: "Reset",
    next_game_our_win: "Lock Result: Win → Next Game",
    next_game_opp_win: "Lock Result: Loss → Next Game",
    meta_comfort_slider: "Patch Meta ↔ Player Comfort",
    top_ban_call: "#1 BAN CALL",
    top_pick_call: "#1 PICK CALL",
    click_to_ban: "Click to Ban",
    click_to_pick: "Click to Pick",
    safe_to_ban_badge: "Safe to Ban",
    fp1_self_protect_note: "FP1 Self-Ban Protected",
    draft_edge_heading: "Symmetric Draft Win-Impact",
    pregame_elo_prior: "Pre-Draft Baseline",
    net_draft_edge: "Live Draft Delta",
    projected_win_prob: "Win Projection",
    top_recommendations: "Backtest-Parity Slot Recommendations",
    predicted_opp_responses: "Predicted Opponent Response",
    ban_intent_heading: "Ban Intent & Duo-Lock Radar",
    role_pinch_heading: "Phase-2 Open-Role Pinch",
    live_macro_read_heading: "Live Season 16 Macro & Comp Balance",
    first_selection_advisor_heading: "2026 First Selection Empirical Brief",
    load_real_series: "Pro Bo5 Replays",
    early_blind_sword: "Phase-1 Blind Roles",
    final_counter_slot: "SP5 Final Counter Roles",
    unfilled_roles: "Open Roles",
    bans_label: "Bans",
    factor_comfort: "Comfort/Form",
    factor_synergy: "2v2 Synergy",
    factor_counter: "Lane Counter",
    factor_gd14: "Lane GD@14m",
    factor_comp: "Comp Balance",
    factor_pool: "Pool Health",
    timer_off: "30s Clock",
    load_game_short: "Game ",
    // Evidence Drawer & Methodology Modal
    evidence_drawer_title: "Evidence Breakdown",
    evidence_empty: "No split shown: one part holds only 1-2 games, so it would point to single matches.",
    close_drawer: "Close",
    validation_heading: "2026 Walk-Forward Holdout Backtest & Model Truth",
    zero_leakage_note:
      "Strict rolling-origin chronological evaluation: every 2026 draft slot is predicted solely from matches played strictly prior to its timestamp — and live UI runs the exact exported policy weights.",
    symmetry_verified_badge: "Symmetry Verified: P(A) + P(B) = 100.0%",
    stage_sheet_title: "Riot-Compliant 1-Page Stage Reference Sheet",
    // Champion Film Room & Broadcast Match Screen (V3.1)
    film_room_eyebrow: "Match Film Room & Draft Order Inspector",
    film_scope_player: "Player Scope",
    film_scope_team: "Team Scope",
    film_scope_coach: "Coach Scope",
    film_scope_global: "All Pro Matches",
    film_filter_tournament: "All Tournaments",
    film_filter_patch: "All Patches",
    film_filter_vs_all: "All Matchups",
    film_lane_matchups: "Lane Matchup Breakdown (Click to Filter)",
    film_ally_synergies: "Top Ally Co-Picks in Filtered Games",
    film_match_list_heading: "Official Pro Matches",
    film_open_match_screen: "Match & Draft Screen",
    film_back_to_list: "Back to Film Room",
    film_draft_timeline_heading: "Complete 20-Turn Draft Order (Bans & Pick Sequence)",
    film_box_score_heading: "5v5 Lane Matchup Box Score (GRID Telemetry)",
    film_load_in_cockpit: "Simulate / Branch This Draft Live",
    film_full_corpus_badge: "Full Local GRID Corpus Active",
    film_showcase_mode_badge: "Public C9 Replays (GRID License)",
    film_inspect_coach_btn: "Coach Film Room",
    film_inspect_champ_hint: "Click any champion for Tournament, Matchup & Full Draft Replay",
    // Patch & Tournament Meta Shift Drawer (V3.2)
    patch_intel_btn: "Patch Intel",
    patch_intel_title: "Patch & Tournament Meta Shift Intelligence",
    patch_intel_subtitle:
      "Empirical patch-by-patch meta risers, fallers, and exact tournament patch timelines measured directly from 1,697 official GRID pro games.",
    patch_mode_by_patch: "By Patch",
    patch_mode_by_tournament: "By Tournament",
    patch_risers_heading: "Surging Champions (+Presence vs Prior Patches)",
    patch_fallers_heading: "Falling Champions (−Presence vs Prior Patches)",
    patch_top_priority_heading: "Top Priority Champions on This Patch",
    patch_tournament_timeline: "Exact Patches Played in This Tournament",
    match_gold_curve_heading: "Match Gold Diff Trajectory & Major Objectives",
    comp_profile_heading: "Side-by-Side Comp Profile",
    role_pick_priority_heading: "Role Pick Priority (Avg Slot 1–5)",
    team_gold_curve_heading: "Team Average Gold Trajectory (0–30m)",
    patch_mode_draft_order: "Draft Order & Blind Picks",
    // Pro-Coach V6.2 Touches (Scrim Intel, Flex Override, 1v1 Lane Strip, Win-Condition)
    scrim_intel_badge: "Scrim Intel",
    scrim_add_btn: "Add Scrim / Pocket Pick",
    scrim_must_ban: "Must-Ban",
    scrim_watch: "Watch / Pocket",
    scrim_note_placeholder: "Note (e.g., 3-0 scrims, SoloQ spam)...",
    scrim_save_btn: "Flag Threat",
    scrim_empty_hint: "Starts empty by design (private browser storage — official GRID feeds contain no private scrims). Flag enemy scrim/SoloQ picks or import CSV to boost Live Draft & Stage Sheet.",
    lane_strip_title: "1v1 Lane Matchups & Win Condition",
    lane_strip_hint: "Click any lane for pro GD@14m & 2:55/8:00 prio · click a pick's role tag to test Flex swaps",
    win_con_label: "Win Condition",
    flex_swap_hint: "Click to test Flex role swap",
    flex_reset_btn: "Reset Flex",
    // Rival-Beating V6.3 Upgrades (RoFS Minimax, Draft-to-Macro Causal Deltas, Official VOD Bridge)
    rofs_minimax_title: "2026 First Selection Advisor (Side vs. Pick Order)",
    rofs_minimax_sub: "Finds your best Stage-1 claim (Side or Pick Order) assuming the opponent picks their strongest Stage-2 reply.",
    rofs_minimax_floor: "Worst-Case Win%",
    rofs_apply_branch: "Apply",
    draft_macro_causal_title: "Draft → Early Macro Causal Linkages",
    draft_macro_causal_sub: "Measured GRID shifts vs team baseline when a specific jungler or priority champion is locked.",
    watch_official_vod: "Watch VOD",
    // Stage Whiteboard & Coach Pack V6.4
    whiteboard_btn: "Stage Whiteboard",
    whiteboard_title: "Interactive Coach Whiteboard & Stage Binder",
    whiteboard_sub: "Preview your Riot-legal 1-page stage sheet, review contested picks & Season 16 timings, edit IF–THEN rules, or export your Bo5 Coach Pack.",
    whiteboard_contested: "Contested Shared Picks",
    whiteboard_timeline: "Season 16 Early-Game Whiteboard (0:55 → 8:00)",
    whiteboard_ifthen: "IF → THEN Stage Decision Tree",
    whiteboard_export_json: "Export Pack (.json)",
    whiteboard_import_json: "Import Pack",
    whiteboard_print_a4: "Print 1-Page A4",
    // World-Class Ergonomics & Navigation V6.5 / Unified Prep Hub V6.6
    back_to_prefix: "Back to",
    redo_btn: "Redo",
    shortcuts_btn: "Shortcuts",
    shortcuts_title: "Keyboard Shortcuts",
    shortcuts_sub: "Navigate workspaces, search champions, and step through 20-turn pro replays without leaving the keyboard.",
    hover_intel_hint: "Hover any champion for starter stats · Press / to search",
    prep_tab_brief: "60s Brief",
    prep_tab_pool: "Pool & Tiers",
    prep_tab_scouting: "Team Scouting",
    prep_tab_players: "Players & 1v1",
    prep_tab_film: "Match Film",
    prep_tab_patch: "Patch Meta",
    nav_pool: "Pool & Tiers",
    nav_tools_menu: "Tools",
    brief_mode_attack: "Attack",
    brief_mode_self_scout: "Our Weaknesses",
    brief_self_scout_banner_title: "Opponent's Eyes (Self-Scout):",
    brief_return_attack: "Back to Opponent Brief",
    five_axis_title: "5-Axis Comp Audit",
    draft_review_copy_btn: "Copy Draft Review",
    draft_review_copied: "Post-draft review copied (Discord/Notion ready)",
    grid_filter_all: "All",
    grid_filter_our_comfort: "Our Comfort",
    grid_filter_opp_threats: "Opp Threats",
    grid_filter_flex: "Flex",
    grid_filter_blind: "Blind-Safe",
    pool_matrix_title: "5-Lane Champion Pool & Tier Board",
    pool_matrix_sub:
      "Auto-built from 1,697 official GRID matches — click any champion to assign a local coach tier (S · A · Pocket · Ban).",
    // Phase 2 V7.1: Fearless Vault Economy, Bo5 Pinch Stress Test, Multi-Branch Tree
    vault_class_open_label: "Open Meta Pool",
    pinch_test_title: "Role Pinch Stress Test",
    pinch_test_sub:
      "Simulate spending target bans on a lane after prior Fearless burns — spot which starter runs out of comfort picks.",
    pinch_side_opp: "Pinch Opponent",
    pinch_side_our: "Stress-Test Ours",
    branches_btn: "Branches",
    branches_title: "Scenario Branch Tree (A / B / C)",
    branches_sub:
      "Snapshot up to 3 draft lines (e.g. Ryze Banned vs Red Counter), switch cleanly, and compare divergence turn-by-turn.",
    export_csv_btn: "Export CSV",
    legal_footer:
      "Match data is provided by GRID. d-Rift is not endorsed by Riot Games and does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.",
  },
} as const;

export type TranslationKey = keyof (typeof DICTIONARY)["en"];

export function t(_locale: Locale, key: TranslationKey): string {
  return DICTIONARY.en[key];
}

/** Deterministic integer formatting (never inherits OS mismatch). */
export function fmtInt(n: number, _locale: Locale = "en"): string {
  return n.toLocaleString("en-US");
}

/** Win-Loss record (`19W–13L`). */
export function fmtWL(wins: number, losses: number, _locale: Locale = "en"): string {
  return `${wins}W–${losses}L`;
}

/** Clear game label (`Game 1` .. `Game 5`). */
export function fmtGameShort(gameNumber: number, _locale: Locale = "en"): string {
  return `Game ${gameNumber}`;
}

export function roleLabel(role: string, _locale: Locale = "en"): string {
  const enMap: Record<string, string> = {
    top: "TOP",
    jungle: "JGL",
    mid: "MID",
    bot: "BOT",
    support: "SUP",
  };
  return enMap[role] ?? role.toUpperCase();
}

export function archetypeLabel(arch: string, _locale: Locale = "en"): string {
  const enMap: Record<string, string> = {
    dive: "Hard Dive",
    front_to_back: "Front-to-Back",
    skirmish: "2v2 Skirmish",
    poke_siege: "Poke / Siege",
    pick_catch: "Pick / Catch",
    split_131: "1-3-1 Split",
  };
  return enMap[arch] ?? arch;
}

export function localizeTellLabel(label: string, _locale: Locale = "en"): string {
  return label;
}

/** Grammatically clean English possessive ("Gen.G Esports'" / "Caps'" vs "Cloud9 Kia's"). */
export function possessive(name: string): string {
  return name.endsWith("s") || name.endsWith("S") ? `${name}'` : `${name}'s`;
}

/** "SP B1" -> "2nd-pick team, ban 1": the short codes stay in the timeline and exports only. */
export function plainTurnLabel(label: string): string {
  const m = /^(FP|SP) ([BP])(\d)$/.exec(label);
  if (!m) return label;
  return `${m[1] === "FP" ? "1st" : "2nd"}-pick team, ${m[2] === "B" ? "ban" : "pick"} ${m[3]}`;
}

/** Display names for coach tags. The tag keys stay as they are for the ranking code. */
export function plainTag(tag: string): string {
  return tag === "Comp Deny" ? "Breaks their comp" : tag;
}
