export type Role = "top" | "jungle" | "mid" | "bot" | "support";
export type MapSide = "blue" | "red";
export type PickOrder = "first" | "second";
export type Locale = "en" | "tr";
export type ActiveScreen = "explorer" | "dossier" | "cockpit" | "validation";
export type ScenarioKey =
  | "all"
  | "blue"
  | "red"
  | "first_pick"
  | "second_pick"
  | "red_fp"
  | "fearless_g3_plus";

export interface ScenarioBanItem {
  champion: string;
  count: number;
  rate: number;
  role: Role;
  target_player?: string;
}

export interface ScenarioTurnPickItem {
  champion: string;
  games: number;
  wins: number;
  wr: number;
  role: Role;
  player: string;
  slot_label?: string;
  sp5_count?: number;
}

export interface ScenarioChampRow {
  champion: string;
  role: Role;
  player: string;
  picks: number;
  wins: number;
  wr: number;
  bans_by: number;
  bans_against: number;
  blind_p1: number;
  counter_p2: number;
  archetype: string;
  damage: string;
}

export interface ScenarioArchetypeRow {
  archetype: string;
  games: number;
  wins: number;
  share: number;
  wr: number;
  top_champs: string[];
}

export interface ScenarioDuoRow {
  champ_a: string;
  champ_b: string;
  player_a: string;
  player_b: string;
  games: number;
  wins: number;
  wr: number;
}

export interface ScenarioSlice {
  summary: {
    games: number;
    wins: number;
    wr: number;
    avg_duration_sec: number;
    first_blood_rate: number;
    first_grubs_rate: number;
    first_dragon_rate: number;
    herald_rate: number;
    baron_rate: number;
    lane_swap_rate: number;
    jungle_start_top_rate: number;
    first_gank_shares: { top: number; mid: number; bot: number };
    plate_shares: { top: number; mid: number; bot: number };
  };
  draft_flow: {
    ban_phase_1: {
      bans_by: ScenarioBanItem[];
      bans_against: ScenarioBanItem[];
    };
    pick_phase_1: {
      opening_role_shares: Record<Role, number>;
      first_turn_picks: ScenarioTurnPickItem[];
      followup_turn_picks: ScenarioTurnPickItem[];
    };
    ban_phase_2: {
      bans_by: ScenarioBanItem[];
      bans_against: ScenarioBanItem[];
    };
    pick_phase_2: {
      closing_role_shares: Record<Role, number>;
      closing_picks: ScenarioTurnPickItem[];
    };
  };
  champion_picks: ScenarioChampRow[];
  compositions: {
    archetypes: ScenarioArchetypeRow[];
    duos_mid_jungle: ScenarioDuoRow[];
    duos_bot_support: ScenarioDuoRow[];
  };
}

export interface TeamExplorerSlices {
  region: string;
  side_order_matrix: Record<
    "blue_fp" | "blue_sp" | "red_fp" | "red_sp",
    { games: number; wins: number; wr: number }
  >;
  game_number_splits: Array<{
    label: string;
    games: number;
    wins: number;
    wr: number;
    top_archetype: string;
  }>;
  signature_comps: Array<{
    patch: string;
    date: string;
    side: MapSide;
    is_fp: boolean;
    won: boolean;
    game_number: number;
    opponent: string;
    archetype: string;
    lineup: Record<Role, string>;
  }>;
  recent_series: Array<{
    date: string;
    event: string;
    patch: string;
    opponent: string;
    our_wins: number;
    opp_wins: number;
    won_series: boolean;
  }>;
  scenarios: Record<ScenarioKey, ScenarioSlice>;
}

export interface PoolEntry {
  champion: string;
  games: number;
  wins: number;
  raw_wr: number;
  eb_wr: number;
  wilson_90: [number, number];
  recent_games: number;
  recent_wins: number;
  hot_streak: boolean;
  pocket_flex: boolean;
  patch_meta_presence: number;
  tier: "comfort" | "familiar" | "pocket";
}

export interface PlayerProfile {
  player_id: string;
  player_name: string;
  role: Role;
  is_starter: boolean;
  games: number;
  wins: number;
  win_rate: number;
  first_seen: string;
  last_seen: string;
  comfort_count_ge3: number;
  played_distinct: number;
  pool: PoolEntry[];
}

export interface CoachingRegimeInfo {
  regime_id: string;
  head_coach: string;
  assistants: string[];
  era_label: string;
  verified: boolean;
  notes: string;
  games: number;
  wins: number;
  first_date: string;
  last_date: string;
}

export interface CoachDna {
  active_regime: CoachingRegimeInfo;
  all_regimes: CoachingRegimeInfo[];
  sample_games: number;
  phase1_target_ban_rate: number;
  phase1_meta_ban_rate: number;
  phase1_bans_n: number;
  phase2_role_pinch_rate: number;
  phase2_self_protect_rate: number;
  phase2_bans_n: number;
  first_selection_2026: {
    post_loss_opportunities: number;
    chose_blue_side_rate: number;
    retained_first_pick_rate: number;
    red_side_first_pick_rate: number;
    red_side_2026_n: number;
  };
  early_blind_role_shares: Record<Role, number>;
  counter_pick_role_shares: Record<Role, number>;
  player_comfort_pick_rate: number;
  patch_meta_pick_rate: number;
  preferred_archetypes: { archetype: string; share: number; games: number }[];
  fearless_g3_plus: {
    games: number;
    archetype_pivot_rate: number;
    comfort_retention_rate: number;
  };
}

export interface FlexMatrixItem {
  champion: string;
  flex_type: "fake_flex" | "verified_roster_flex" | "surprise_flex";
  dominant_role: Role;
  dominant_share: number;
  total_games: number;
  role_counts: Partial<Record<Role, number>>;
  global_roles: Partial<Record<Role, number>>;
}

export interface RateStat {
  k: number;
  n: number;
  rate: number;
  wilson_90: [number, number];
}

export interface JunglerPlanRead {
  games: number;
  start_top_prob: number;
  first_grubs_prob: number;
  first_dragon_prob: number;
  primary_gank_lane: "top" | "mid" | "bot";
  gank_counts: { top: number; mid: number; bot: number };
}

export interface TeamMacroProfile {
  games: number;
  wins: number;
  avg_duration_sec: number;
  blue_side: { games: number; wins: number; wr: number };
  red_side: { games: number; wins: number; wr: number };
  first_pick_order: { games: number; wins: number; wr: number };
  second_pick_order: { games: number; wins: number; wr: number };
  first_blood: RateStat;
  first_grubs: RateStat;
  first_dragon: RateStat;
  herald: RateStat;
  baron: RateStat;
  atakhan_2025_only: { k: number; n: number; rate: number } | null;
  jungle_start_top: RateStat;
  first_gank_shares: { top: number; mid: number; bot: number };
  first_gank_n: number;
  lane_swap_rate: number;
  plate_shares_0_14m: { top: number; mid: number; bot: number };
  plates_total_n: number;
  early_kill_grid_24: number[][];
  jungler_plan_reads: Record<string, JunglerPlanRead>;
  tournament_calibration: {
    active_event: string;
    event_games: number;
    event_win_rate: number;
    historical_grubs_rate: number;
    event_grubs_rate: number;
    grubs_drift: number;
    historical_dragon_rate: number;
    event_dragon_rate: number;
    dragon_drift: number;
  };
}

export interface StatisticalTell {
  family: "macro" | "draft";
  label: string;
  champion?: string;
  k: number;
  n: number;
  rate: number;
  league_rate: number;
  z_score: number;
  rank_score: number;
  wilson_90: [number, number];
  grade: "strong" | "moderate" | "low_sample";
}

export interface HowToWinCard {
  type: "priority_denial" | "fearless_role_pinch";
  champion?: string;
  player_name: string;
  role: Role;
  with_k?: number;
  with_n?: number;
  with_wr?: number;
  without_wr?: number;
  wr_drop_when_denied?: number;
  hot_streak?: boolean;
  wilson_90?: [number, number];
  comfort_count_ge3?: number;
  played_distinct?: number;
  key_champions?: string[];
  grade: "strong" | "moderate" | "low_sample";
  impact_score: number;
}

export interface ProtectPickItem {
  champion: string;
  banned_against_k: number;
  games_n: number;
  ban_against_rate: number;
  wilson_90: [number, number];
  player_name: string;
  role: Role;
  player_games: number;
  player_wr: number;
}

export interface TeamDossier {
  team_id: string;
  team_name: string;
  elo: number;
  events: string[];
  last_seen: string;
  active_lineup: Record<Role, PlayerProfile>;
  substitutes: PlayerProfile[];
  coach_dna: CoachDna;
  flex_matrix: FlexMatrixItem[];
  macro: TeamMacroProfile;
  tells: StatisticalTell[];
  how_to_win: HowToWinCard[];
  protect_our_picks: ProtectPickItem[];
  frequent_bans_phase1: { champion: string; k: number; n: number; rate: number }[];
  first_pick_favorites: { champion: string; k: number; n: number; rate: number }[];
  base_win_rate: number;
  explorer?: TeamExplorerSlices;
}

export interface DossiersBundle {
  ref_date: string;
  active_patch_window: string[];
  all_patches: string[];
  global_role_probs: Record<string, Record<Role, number>>;
  global_flex_champions: string[];
  patch_presence: Record<string, number>;
  league_baselines: Record<string, number>;
  teams: Record<string, TeamDossier>;
}

export interface ChampionModelEntry {
  name: string;
  dd_key: string;
  damage: "AD" | "AP" | "MIX" | "TANK";
  engage: number;
  frontline: number;
  peel: number;
  range_poke: number;
  early_prio: number;
  scaling: number;
  archetype: "dive" | "front_to_back" | "poke_siege" | "split_131" | "pick_catch" | "skirmish";
  role_probs: Record<Role, number>;
  pro_picks: number;
  patch_pick_rate: number;
  patch_ban_rate: number;
  patch_presence: number;
  elo_adj_edge: number;
  blind_safety: number;
}

export interface SynergyPair {
  a: string;
  b: string;
  games: number;
  lift: number;
  elo_edge: number;
  duo_lock_threat: boolean;
}

export interface LaneCounter {
  role: Role;
  champ: string;
  vs: string;
  games: number;
  elo_edge: number;
}

export interface SetupBanTell {
  protects: string;
  watch_picks: string[];
  counter_response: string[];
}

export interface DraftModelBundle {
  logistic_weights: {
    intercept: number;
    elo_diff_400: number;
    map_side_blue: number;
    first_pick_order: number;
    comfort_form: number;
    duo_synergy: number;
    lane_counter: number;
    comp_structure: number;
    fearless_pool_health: number;
  };
  champions: Record<string, ChampionModelEntry>;
  synergy_pairs: SynergyPair[];
  lane_counters: LaneCounter[];
  setup_ban_tells: Record<string, SetupBanTell>;
}

export interface ShowcaseGame {
  game_number: number;
  patch: string;
  duration_sec: number;
  winner_team_id: string;
  first_pick_team_id: string;
  team1_side: MapSide;
  team2_side: MapSide;
  draft_actions: { seq: number; type: "ban" | "pick"; team_id: string; champion: string }[];
  lineups: { team_id: string; player_name: string; role: Role; champion: string }[];
}

export interface ShowcaseSeries {
  series_id: string;
  event: string;
  stage: string;
  date: string;
  patch: string;
  team1_id: string;
  team1_name: string;
  team2_id: string;
  team2_name: string;
  score_summary: string;
  games: ShowcaseGame[];
}

export interface PolicyMetrics {
  actions_n: number;
  top1: number;
  top3: number;
  top5: number;
  top5_ci95: [number, number];
  logloss: number;
  logloss_ci95: [number, number];
  picks_top5: number;
  bans_top5: number;
  fearless_g3_plus_actions_n: number;
  fearless_g3_plus_top5: number;
}

export interface ValidationReportBundle {
  build_seconds: number;
  hygiene: {
    total_series_files: number;
    valid_series_ingested: number;
    total_lol_game_rows: number;
    excluded_invalid_session_rows: number;
    excluded_unfinished_rows: number;
    deduped_dual_session_rows: number;
    valid_finished_games: number;
    clean_20_action_draft_games: number;
    partial_draft_action_games: number;
    six_player_roster_filtered_sides: number;
    games_2026: number;
    red_side_first_pick_games_2026: number;
    red_side_first_pick_rate_2026: number;
  };
  role_inference: { players_inferred: number };
  backtest_2026: {
    eval_start_date: string;
    next_action_prediction: {
      patch_meta_only: PolicyMetrics;
      team_habit_only: PolicyMetrics;
      draftedge_full: PolicyMetrics;
    };
    outcome_draft_edge_model: {
      train_games_pre2026: number;
      holdout_games_2026: number;
      side_baseline_logloss: number;
      elo_plus_first_selection_logloss: number;
      draftedge_full_logloss: number;
      side_baseline_brier: number;
      elo_plus_first_selection_brier: number;
      draftedge_full_brier: number;
      draftedge_holdout_accuracy: number;
    };
  };
}

export interface DraftTurnSlot {
  seq: number; // 1..20
  phase: 1 | 2;
  type: "ban" | "pick";
  orderSlot: "FP" | "SP";
  label: string; // e.g. "FP B1", "SP P1"
  teamId: string;
}

export interface FearlessBurnRecord {
  champion: string;
  gameNumber: number;
  teamId: string;
  role?: Role;
}
