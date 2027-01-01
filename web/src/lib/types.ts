export type Role = "top" | "jungle" | "mid" | "bot" | "support";
export type MapSide = "blue" | "red";
export type PickOrder = "first" | "second";
export type Locale = "en";
export type SeriesFormat = "bo3" | "bo5";
export type MatchFormat = "bo1" | "bo3" | "bo5";
export type ActiveWorkspace =
  | "prep"
  | "pool"
  | "bo3"
  | "plan"
  | "practice"
  | "draft"
  | "proof"
  | "scouting"
  | "players";
export type LegacyWorkspace = ActiveWorkspace | "home" | "planner" | "series" | "cockpit" | "scrim";
export type EraScope = "active" | "all_time";
export type ScenarioKey =
  | "all"
  | "blue"
  | "red"
  | "first_pick"
  | "second_pick"
  | "red_fp"
  | "fearless_g3_plus";

/** Two halves of one count: `[k1, n1, k2, n2]`. */
export type SplitCounts = [k1: number, n1: number, k2: number, n2: number];

/** Aggregate evidence behind a `k/n`. A split is left out when either half holds 1-2 games. */
export interface EvidenceSplits {
  /** Blue side, then Red side. */
  side?: SplitCounts;
  /** Latest patches (see `evidence_window.recent_patches`), then earlier patches. */
  period?: SplitCounts;
}

export interface EvidenceSecondaryGroup {
  title: string;
  champion?: string;
  splits?: EvidenceSplits;
  recentPatches?: string[];
  totalK: number;
  totalN: number;
  totalLabel?: string;
}

export interface EvidenceSelection {
  title: string;
  subtitle: string;
  teamId?: string;
  teamName: string;
  champion?: string;
  splits?: EvidenceSplits;
  /** Patches covered by the first half of `splits.period`. */
  recentPatches?: string[];
  totalK: number;
  totalN: number;
  totalLabel?: string;
  secondaryGroup?: EvidenceSecondaryGroup;
}

export interface ScenarioBanItem {
  champion: string;
  count: number;
  rate: number;
  role: Role;
  target_player?: string;
  splits?: EvidenceSplits;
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
  splits?: EvidenceSplits;
}

export interface ScenarioChampRow {
  champion: string;
  role: Role;
  player: string;
  picks: number;
  wins: number;
  wr: number;
  avg_gd14: number | null;
  bans_by: number;
  bans_against: number;
  blind_p1: number;
  counter_p2: number;
  archetype: string;
  damage: string;
  splits?: EvidenceSplits;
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

export interface TeamAvgGoldCurve {
  mins: number[];
  all: Array<number | null>;
  wins: Array<number | null>;
  losses: Array<number | null>;
}

export interface ScenarioSlice {
  summary: {
    games: number;
    wins: number;
    wr: number;
    avg_duration_sec: number;
    first_blood_rate: number;
    first_scuttle_rate?: number;
  first_scuttle_top_rate?: number | null;
    first_grubs_rate: number;
    first_dragon_rate: number;
    first_turret_rate: number;
    dragon_soul_rate: number;
    herald_rate: number;
    baron_rate: number;
    lane_swap_rate: number;
    avg_gd14: number | null;
    avg_gd10: number | null;
    avg_vision_per_min: number | null;
    avg_control_wards: number | null;
    avg_wards_cleared_per_min: number | null;
    avg_oracle_lens_sec: number | null;
    avg_baron_power_play: number | null;
    baron_power_plays_n: number;
    closeout_k: number;
    closeout_n: number;
    closeout_rate: number | null;
    comeback_k: number;
    comeback_n: number;
    comeback_rate: number | null;
    avg_forward_pct: number | null;
    jungle_start_top_rate: number | null;
    jungle_start_n: number;
    jungle_path_top: Array<[number, number]>;
    jungle_path_bot: Array<[number, number]>;
    first_gank_shares: { top: number; mid: number; bot: number };
    first_gank_n: number;
    plate_shares: { top: number; mid: number; bot: number };
    plates_total_n: number;
    kill_cells: Array<[number, number, number]>;
    avg_gold_curve?: TeamAvgGoldCurve | null;
  };
  draft_flow: {
    draft_20_n: number;
    role_avg_pick_slot?: Partial<Record<Role, number | null>>;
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
    { games: number; wins: number; wr: number; splits?: EvidenceSplits }
  >;
  game_number_splits: Array<{
    label: string;
    games: number;
    wins: number;
    wr: number;
    avg_gd14?: number | null;
    top_archetype: string;
  }>;
  /** Active-era record per draft archetype; not exported for the all-time view. */
  archetype_profile?: Array<{
    archetype: string;
    games: number;
    wins: number;
    wr: number;
    avg_gd14: number | null;
    wilson_90: [number, number];
  }>;
  /** Series and game record per tournament, latest first; not exported for the all-time view. */
  event_record?: Array<{
    event: string;
    series: number;
    series_wins: number;
    series_losses: number;
    games: number;
    wins: number;
  }>;
  scenarios: Partial<Record<ScenarioKey, ScenarioSlice>> & { all: ScenarioSlice };
}

export interface PoolEntry {
  champion: string;
  games: number;
  wins: number;
  raw_wr: number;
  eb_wr: number;
  wilson_90: [number, number];
  avg_gd14: number | null;
  avg_kda?: number | null;
  avg_kp?: number | null;
  blind_p1?: number;
  counter_p2?: number;
  recent_games?: number;
  recent_wins?: number;
  hot_streak?: boolean;
  pocket_flex?: boolean;
  patch_meta_presence?: number;
  tier: "comfort" | "familiar" | "pocket";
  splits?: EvidenceSplits;
  /**
   * Coach says the player has this champion ready. Used for planning, suggestions and pool depth only:
   * it never changes the match record above and never enters Win%.
   */
  coachReady?: "core" | "scrim";
}

export interface PlayerProfile {
  player_id: string;
  player_name: string;
  role: Role;
  is_starter: boolean;
  /** Set when the profile comes from another team's dossier: that team's recent patches. */
  evidence_patches?: string[];
  games: number;
  wins: number;
  win_rate: number;
  avg_gd14: number | null;
  avg_xpd14?: number | null;
  xpd14_n?: number;
  avg_gpm?: number | null;
  avg_gold_pct?: number | null;
  avg_cs_per_min?: number | null;
  avg_control_wards?: number | null;
  avg_wards_cleared_per_min?: number | null;
  avg_solo_kills?: number | null;
  avg_solo_deaths?: number | null;
  avg_early_deaths_14m?: number | null;
  avg_vision_per_min: number | null;
  avg_kp: number | null;
  avg_kda?: number | null;
  avg_kills?: number | null;
  avg_deaths?: number | null;
  avg_assists?: number | null;
  avg_forward_pct?: number | null;
  fb_part_rate?: number;
  p1_blind_rate?: number | null;
  p2_counter_rate?: number | null;
  first_seen: string;
  last_seen: string;
  comfort_count_ge3: number;
  played_distinct: number;
  affinity_live?: Record<string, number>;
  hot_live?: Record<string, number>;
  /** Coach-vetoed champions excluded from auto-fill plans, swaps, and pool suggestions. */
  vetoed_champions?: string[];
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

export interface CoachDnaSlice {
  sample_games: number;
  phase1_target_ban_rate: number | null;
  phase1_meta_ban_rate: number | null;
  phase1_bans_n: number;
  phase2_role_pinch_rate: number | null;
  phase2_self_protect_rate: number | null;
  phase2_bans_n: number;
  first_selection_2026: {
    post_loss_opportunities: number;
    chose_blue_side_rate: number | null;
    retained_first_pick_rate: number | null;
    red_side_first_pick_rate: number | null;
    red_side_2026_n: number;
  };
  early_blind_role_shares: Record<Role, number>;
  counter_pick_role_shares: Record<Role, number>;
  player_comfort_pick_rate: number | null;
  patch_meta_pick_rate: number | null;
  preferred_archetypes: { archetype: string; share: number; games: number }[];
  fearless_g3_plus: {
    games: number;
    archetype_pivot_rate: number | null;
    comfort_retention_rate: number | null;
  };
}

export interface CoachDna extends CoachDnaSlice {
  active_regime: CoachingRegimeInfo;
  all_regimes: CoachingRegimeInfo[];
  regimes_dna: Record<string, CoachDnaSlice>;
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
  splits?: EvidenceSplits;
}

export interface JunglerPlanRead {
  games: number;
  start_top_prob: number;
  first_grubs_prob: number;
  first_dragon_prob: number;
  primary_gank_lane: "top" | "mid" | "bot" | null;
  gank_counts: { top: number; mid: number; bot: number };
}

export interface DuoSynergyEdge {
  role_a: Role;
  player_a: string;
  role_b: Role;
  player_b: string;
  games: number;
  total_assists: number;
  assists_per_game: number;
}

export interface TeamMacroProfile {
  era_label: string;
  games: number;
  wins: number;
  all_time_games: number;
  all_time_wins: number;
  avg_duration_sec: number;
  avg_gd14: number | null;
  avg_vision_per_min: number | null;
  avg_control_wards: number | null;
  avg_wards_cleared_per_min: number | null;
  avg_oracle_lens_sec: number | null;
  avg_baron_power_play: number | null;
  baron_power_plays_n: number;
  closeout_k: number;
  closeout_n: number;
  closeout_rate: number | null;
  comeback_k: number;
  comeback_n: number;
  comeback_rate: number | null;
  avg_forward_pct: number | null;
  blue_side: { games: number; wins: number; wr: number };
  red_side: { games: number; wins: number; wr: number };
  first_pick_order: { games: number; wins: number; wr: number };
  second_pick_order: { games: number; wins: number; wr: number };
  first_blood: RateStat;
  first_grubs: RateStat;
  first_dragon: RateStat;
  first_turret: RateStat;
  dragon_soul: RateStat;
  herald: RateStat;
  baron: RateStat;
  jungle_start_top: RateStat;
  first_scuttle_top?: { k: number; n: number; rate: number | null };
  jungle_path_top: Array<[number, number]>;
  jungle_path_bot: Array<[number, number]>;
  first_gank_shares: { top: number; mid: number; bot: number };
  first_gank_n: number;
  lane_swap_rate: number;
  plate_shares_0_14m: { top: number; mid: number; bot: number };
  plates_total_n: number;
  kill_cells: Array<[number, number, number]>;
  jungler_plan_reads: Record<string, JunglerPlanRead>;
  duo_synergy_network: DuoSynergyEdge[];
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

export type EvidenceGrade = "strong" | "moderate" | "suggestive" | "low_sample";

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
  /** Benjamini-Hochberg adjusted p-value over every habit tested for this team. */
  q_value: number;
  grade: EvidenceGrade;
  splits?: EvidenceSplits;
}

export interface FallbackPick {
  champion: string;
  games: number;
  wins: number;
  wr: number;
}

export interface HowToWinCard {
  type: "priority_denial" | "fearless_role_pinch";
  champion?: string;
  player_name: string;
  role: Role;
  with_k?: number;
  with_n?: number;
  with_wr?: number;
  without_k?: number;
  without_n?: number;
  without_wr?: number;
  wr_drop_when_denied?: number;
  hot_streak?: boolean;
  wilson_90?: [number, number];
  when_burned_fallbacks?: FallbackPick[];
  splits?: EvidenceSplits;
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
  global_ban_rate: number;
  excess_ban_rate: number;
  wilson_90: [number, number];
  player_name: string;
  role: Role;
  player_games: number;
  player_wr: number;
  splits?: EvidenceSplits;
}

export interface FearlessShiftProfile {
  g12_games: number;
  g12_wins: number;
  g12_wr: number | null;
  g12_avg_gd14: number | null;
  g35_games: number;
  g35_wins: number;
  g35_wr: number | null;
  g35_avg_gd14: number | null;
  wr_delta: number | null;
  g12_top_champs: Array<{ champion: string; games: number }>;
  g35_top_champs: Array<{ champion: string; games: number }>;
  distinct_g12: number;
  distinct_g35: number;
}

export interface H2HOpponentRecord {
  opp_id: string;
  opp_name: string;
  games: number;
  wins: number;
  series_wins: number;
  series_losses: number;
  bans_by_us: string[];
  bans_by_opp: string[];
}

export interface TeamDossier {
  team_id: string;
  team_name: string;
  tier: "tier1" | "tier2";
  elo: number;
  events: string[];
  last_seen: string;
  has_2026: boolean;
  games_2026: number;
  active_era_label: string;
  has_dual_era: boolean;
  evidence_window: { recent_patches: string[]; splits?: EvidenceSplits };
  active_lineup: Record<Role, PlayerProfile>;
  substitutes: PlayerProfile[];
  former_players: PlayerProfile[];
  coach_dna: CoachDna;
  flex_matrix: FlexMatrixItem[];
  macro: TeamMacroProfile;
  tells: StatisticalTell[];
  how_to_win: HowToWinCard[];
  protect_our_picks: ProtectPickItem[];
  fearless_shift: FearlessShiftProfile;
  h2h_by_opp: Record<string, H2HOpponentRecord>;
  frequent_bans_phase1: { champion: string; k: number; n: number; rate: number }[];
  first_pick_favorites: { champion: string; k: number; n: number; rate: number }[];
  base_win_rate: number;
  all_time_win_rate: number;
  recent_form_wr?: number;
  explorer: TeamExplorerSlices;
  explorer_all_time: TeamExplorerSlices | null;
}

export interface TeamIndexCard {
  team_id: string;
  team_name: string;
  tier: "tier1" | "tier2";
  region: string;
  events: string[];
  last_seen: string;
  elo: number;
  has_2026: boolean;
  games_2026: number;
  active_era_label: string;
  active_games: number;
  active_wins: number;
  active_wr: number;
  all_games: number;
  all_wins: number;
  all_wr: number;
  avg_gd14: number | null;
  head_coach: string;
  coach_verified?: boolean;
  top_archetype: string;
  starters: Partial<Record<Role, string>>;
}

export interface EmpiricalFsCell {
  wins: number;
  games: number;
  wr: number;
  wilson_90: [number, number];
}

export interface Empirical2026FirstSelection {
  total_2026_games: number;
  blue: EmpiricalFsCell;
  red: EmpiricalFsCell;
  fp: EmpiricalFsCell;
  sp: EmpiricalFsCell;
  blue_fp: EmpiricalFsCell;
  blue_sp: EmpiricalFsCell;
  red_fp: EmpiricalFsCell;
  red_sp: EmpiricalFsCell;
  red_fp_share: number;
}

export interface PlayerDirectoryEntry {
  player_id: string;
  player_name: string;
  role: Role;
  team_id: string;
  team_name: string;
  tier: "tier1" | "tier2";
  region: string;
  era_label: string;
  games: number;
  wins: number;
  win_rate: number;
  avg_gd14: number | null;
  avg_xpd14?: number | null;
  xpd14_n?: number;
  avg_gpm: number | null;
  avg_gold_pct: number | null;
  avg_cs_per_min: number | null;
  avg_control_wards: number | null;
  avg_wards_cleared_per_min: number | null;
  avg_solo_kills: number | null;
  avg_solo_deaths?: number | null;
  avg_early_deaths_14m?: number | null;
  avg_kp: number | null;
  avg_kda: number | null;
  fb_part_rate?: number | null;
  avg_vision_per_min: number | null;
  avg_forward_pct: number | null;
  comfort_count_ge3: number;
  played_distinct: number;
  top_champs: string[];
}

export interface TeamsIndexBundle {
  ref_date: string;
  active_patch_window: string[];
  patch_window_games?: number;
  latest_3_patches?: string[];
  latest_3_patch_games?: number;
  meta_window_note?: string;
  all_patches: string[];
  global_flex_champions: string[];
  patch_presence: Record<string, number>;
  league_baselines: Record<string, number>;
  league_baselines_by_era: {
    "2026": Record<string, number>;
    all: Record<string, number>;
  };
  role_baselines: Record<Role, Record<string, number>>;
  empirical_2026_first_selection: Empirical2026FirstSelection;
  teams: TeamIndexCard[];
  players_directory: PlayerDirectoryEntry[];
}

export interface ChampionModelEntry {
  name: string;
  dd_key: string;
  damage: "AD" | "AP" | "MIX" | "TANK" | "UTIL";
  engage: number;
  frontline: number;
  peel: number;
  range_poke: number;
  early_prio: number;
  scaling: number;
  waveclear?: number;
  tank_shred?: number;
  lockdown_cc?: number;
  sidelane?: number;
  is_tank?: boolean;
  power_window?: "early" | "mid" | "late";
  archetype: "dive" | "front_to_back" | "poke_siege" | "split_131" | "pick_catch" | "skirmish";
  prior_roles?: Role[];
  /** Learned-policy role table (45-day half-life). Must match Python and the MCP server exactly. */
  role_probs: Record<Role, number>;
  /** This season's role shares, shrunk to career shares. Every "can they play this role" rule reads this. */
  active_role_probs: Record<Role, number>;
  pro_picks: number;
  pro_p1_picks: number;
  patch_pick_rate: number;
  patch_ban_rate: number;
  patch_presence: number;
  patch_fp1_rate: number;
  elo_adj_edge: number;
  blind_safety: number;
  avg_pick_slot?: number | null;
  blind_rate?: number | null;
  blind_wr?: number | null;
  blind_games?: number;
}

export interface SynergyPair {
  a: string;
  b: string;
  games: number;
  lift: number;
  elo_edge: number;
  duo_lock_threat: boolean;
}

export interface CounterResponsePair {
  enemy: string;
  response: string;
  games: number;
  lift: number;
}

export interface LaneCounter {
  role: Role;
  champ: string;
  vs: string;
  games: number;
  elo_edge: number;
  avg_gd14: number | null;
}

export interface SetupBanTell {
  protects: string;
  watch_picks: string[];
  counter_response: string[];
}

export interface EmpiricalSetupBanTell {
  pick: string;
  games: number;
  lift: number;
}

export interface TeamHabitsEntry {
  p1_bans: Record<string, number>;
  p2_bans: Record<string, number>;
  p1_picks: Record<string, number>;
  all_picks: Record<string, number>;
  open_picks?: Record<string, number>;
  bans_against: Record<string, number>;
}

export type CompactTreeNode =
  | number
  | [featureIdx: number, threshold: number, left: CompactTreeNode, right: CompactTreeNode];

export interface PolicyResidualGbdt {
  lr: number;
  top_k: number;
  pick?: CompactTreeNode[];
  pick1?: CompactTreeNode[];
  pick2?: CompactTreeNode[];
  ban1: CompactTreeNode[];
  ban2: CompactTreeNode[];
}

export interface EarlyMacroPriors {
  jungle_start?: {
    side_top_rate_2026: Record<MapSide, number>;
    side_top_rate_2025: Record<MapSide, number>;
    champ_side_top_prob: Record<string, Record<MapSide, number>>;
    champ_side_delta_logit?: Record<string, Record<MapSide, number>>;
    jungler_side_top_prob: Record<string, Record<MapSide, number>>;
    team_side_top_prob: Record<string, Record<MapSide, number>>;
  };
  early_gold_lead_14m?: {
    blue_lead_rate: number;
  };
  first_dragon?: {
    blue_fd_rate: number;
  };
}

export interface DraftModelBundle {
  model_version: string;
  policy_weights: Record<string, number>;
  policy_residual_gbdt?: PolicyResidualGbdt;
  early_macro_weights?: Record<string, Record<string, number>>;
  early_macro_priors?: EarlyMacroPriors;
  logistic_weights: {
    intercept: number;
    elo_diff_400: number;
    map_side_blue: number;
    first_pick_order: number;
    comfort_form: number;
    duo_synergy: number;
    lane_counter: number;
    lane_gd14: number;
    comp_structure: number;
    fearless_pool_health: number;
    recent_form_wr?: number;
    comp_tempo_harmony?: number;
    champ_elo_resid?: number;
    player_elo_diff?: number;
    whr_team_diff?: number;
    srs_gd14_diff?: number;
  };
  outcome_bootstrap?: {
    b: number;
    method: string;
    feature_order: string[];
    weights: number[][];
  };
  outcome_priors?: {
    whr_team: Record<string, number>;
    srs_gd14: Record<string, number>;
    player_elo: Record<string, number>;
  };
  champions: Record<string, ChampionModelEntry>;
  team_habits: Record<string, TeamHabitsEntry>;
  synergy_lifts?: Record<string, number>;
  counter_lifts?: Record<string, number>;
  setup_lifts?: Record<string, number>;
  synergy_pairs: SynergyPair[];
  counter_responses?: CounterResponsePair[];
  lane_counters: LaneCounter[];
  setup_ban_tells: Record<string, SetupBanTell>;
  empirical_setup_ban_tells: Record<string, EmpiricalSetupBanTell[]>;
}

export interface ShowcaseLineupEntry {
  team_id: string;
  player_id?: string;
  player_name: string;
  role: Role | string;
  champion: string;
  kills?: number;
  deaths?: number;
  assists?: number;
  cs?: number;
  gd14?: number | null;
  control_wards?: number;
  vision_score?: number;
  solo_kills?: number;
  items?: string[];
  pick_seq?: number;
}

export type CausalReplayTurnTuple = [
  seq: number,
  rank: number,
  prob: number,
  top5: Array<[string, number]>,
];

export interface ShowcaseGame {
  game_id?: string;
  game_number: number;
  patch: string;
  duration_sec: number;
  winner_team_id: string;
  first_pick_team_id: string;
  team1_side: MapSide;
  team2_side: MapSide;
  team1_gd14?: number | null;
  gold_curve?: Array<[number, number]>;
  obj_timeline?: Array<[number, 0 | 1, string]>;
  draft_actions: { seq: number; type: "ban" | "pick"; team_id: string; champion: string }[];
  causal_replay?: CausalReplayTurnTuple[];
  lineups: ShowcaseLineupEntry[];
}

export interface ShowcaseSeries {
  series_id: string;
  event: string;
  stage: string;
  date: string;
  patch: string;
  team1_id: string;
  team1_name: string;
  team1_coach?: string;
  team2_id: string;
  team2_name: string;
  team2_coach?: string;
  score_summary: string;
  games: ShowcaseGame[];
}

export type CompactFilmPlayerTuple = [
  number,
  number,
  number,
  number,
  number,
  number,
  number | null,
  number,
  number,
  number,
  number,
  number[]?,
];

export interface CompactFilmMatch {
  id: string;
  sid: string;
  d: string;
  p: string;
  ev: number;
  gn: number;
  dur: number;
  t1: number;
  t2: number;
  c1: number;
  c2: number;
  t1s: 0 | 1;
  fpt: 0 | 1;
  w: 0 | 1;
  gd14: number | null;
  gc?: Array<[number, number]>;
  obj?: Array<[number, 0 | 1, string]>;
  da: Array<number | [number, number, number]>;
  r1: CompactFilmPlayerTuple[];
  r2: CompactFilmPlayerTuple[];
}

export interface MatchFilmBundle {
  mode: "full_corpus" | "showcase_only";
  games_count?: number;
  champions?: string[];
  events?: string[];
  teams?: Array<[string, string]>;
  players?: Array<[string, string]>;
  coaches?: string[];
  items?: string[];
  matches?: CompactFilmMatch[];
}

export interface HydratedFilmPlayer {
  playerId: string;
  playerName: string;
  role: Role;
  champion: string;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  gd14: number | null;
  controlWards: number;
  visionScore: number;
  soloKills: number;
  pickSeq: number;
  items: string[];
}

export interface HydratedFilmDraftAction {
  seq: number;
  phase: 1 | 2;
  type: "ban" | "pick";
  orderSlot: "FP" | "SP";
  label: string;
  teamId: string;
  teamName: string;
  champion: string;
}

export interface HydratedFilmMatch {
  gameId: string;
  seriesId: string;
  date: string;
  patch: string;
  event: string;
  gameNumber: number;
  durationSec: number;
  team1Id: string;
  team1Name: string;
  team1Coach: string;
  team1Side: MapSide;
  team2Id: string;
  team2Name: string;
  team2Coach: string;
  team2Side: MapSide;
  firstPickTeamId: string;
  winnerTeamId: string;
  team1Gd14: number | null;
  goldCurve: Array<[number, number]>;
  objTimeline: Array<[number, 0 | 1, string]>;
  draftActions: HydratedFilmDraftAction[];
  team1Roster: HydratedFilmPlayer[];
  team2Roster: HydratedFilmPlayer[];
}

export interface PatchShiftEntry {
  champion: string;
  prev: number;
  curr: number;
  delta: number;
}

export interface PatchTopChampEntry {
  champion: string;
  presence: number;
  pick_rate: number;
  ban_rate: number;
  wr: number | null;
  picks_n: number;
}

export interface PatchIntelRecord {
  patch: string;
  season: number;
  games: number;
  date_min: string;
  date_max: string;
  tournaments: string[];
  blue_wr: number;
  fp_wr: number;
  red_fp_share: number;
  avg_dur_sec: number;
  prev_baseline_patches: string[];
  top_meta: PatchTopChampEntry[];
  rising: PatchShiftEntry[];
  falling: PatchShiftEntry[];
}

export interface TournamentPatchSlice {
  patch: string;
  games: number;
  blue_wr: number;
  red_fp_share: number;
}

export interface TournamentIntelRecord {
  event: string;
  region: string;
  season: number;
  games: number;
  teams_n: number;
  date_min: string;
  date_max: string;
  blue_wr: number;
  red_fp_share: number;
  avg_dur_sec: number;
  patches: TournamentPatchSlice[];
  top_picks: Array<{ champion: string; rate: number; count: number }>;
  top_bans: Array<{ champion: string; rate: number; count: number }>;
}

export interface PatchIntelBundle {
  latest_patch: string;
  patches: PatchIntelRecord[];
  tournaments: TournamentIntelRecord[];
}

export interface FilmRoomQuery {
  champion?: string;
  teamId?: string;
  teamName?: string;
  playerId?: string;
  playerName?: string;
  coachName?: string;
  role?: Role | "all";
  vsChampion?: string;
  initialEvent?: string;
  initialPatch?: string;
  initialMatchId?: string;
  initialMatchHint?: {
    date: string;
    oppName: string;
    gameNumber: number;
  };
}

export interface PolicyMetrics {
  actions_n: number;
  top1: number;
  top3: number;
  top5: number;
  top5_ci95: [number, number];
  logloss: number;
  logloss_ci95: [number, number];
  ece_top1?: number;
  ece_top5?: number;
  picks_top5: number;
  bans_top5: number;
  fearless_g3_plus_actions_n: number;
  fearless_g3_plus_top5: number;
}

export interface ParityVector {
  action_type: "ban" | "pick";
  seq_num: number;
  game_number?: number;
  acting_team_id: string;
  opp_team_id: string;
  acting_pids: string[];
  opp_pids: string[];
  our_picks: string[];
  opp_picks: string[];
  our_bans: string[];
  opp_bans: string[];
  prior_series_bans?: string[];
  prior_series_bans_opp?: string[];
  top8_expected: Array<{ champion: string; raw_score: number; prob: number }>;
}

export interface BanRerankBenchmark {
  bans_n: number;
  static_sheet_all156_top5: number;
  v4_all156_top5: number;
  phase1_top5: number;
  phase2_top5: number;
  top12_sheet_n: number;
  top12_sheet_coverage: number;
  sheet_rerank_baseline_top3: number;
  sheet_rerank_v4_top3: number;
  sheet_rerank_lift_top3_ci95: [number, number];
  sheet_rerank_baseline_top5: number;
  sheet_rerank_v4_top5: number;
  sheet_rerank_lift_top5_ci95: [number, number];
}

export interface EarlyMacroTaskMetrics {
  n: number;
  train_n?: number;
  scope?: string;
  accuracy: number;
  accuracy_ci95: [number, number];
  logloss: number;
  brier: number;
  majority_class_accuracy?: number;
  baseline_side_accuracy: number;
  baseline_side_logloss: number;
  baseline_side_brier: number;
  baseline_elo_side_accuracy?: number;
  baseline_elo_side_logloss?: number;
  baseline_elo_side_brier?: number;
  coinflip_logloss: number;
  high_conf_threshold: number;
  high_conf_n: number;
  high_conf_coverage: number;
  high_conf_accuracy: number;
  baseline_high_conf_n: number;
  baseline_high_conf_accuracy: number;
  weights: Record<string, number>;
  non_negative_monotonic: boolean;
  max_symmetry_error?: number;
  blue_top_start_rate?: number;
  red_top_start_rate?: number;
}

export interface FeatureAblationEntry {
  id: string;
  label: string;
  top5: number;
  delta_top5_pp: number;
  logloss: number;
  delta_logloss: number;
}

export interface EarlyMacroBacktestBundle {
  jungle_start: EarlyMacroTaskMetrics;
  early_gold_lead_14m: EarlyMacroTaskMetrics;
  first_dragon: EarlyMacroTaskMetrics;
}

export interface OutcomeCalibrationBin {
  label: string;
  n: number;
  mean_pred: number;
  obs_wr: number;
  abs_gap: number;
}

export interface OutcomeSliceMetrics {
  holdout_games: number;
  coinflip_50_logloss: number;
  coinflip_50_brier: number;
  map_side_only_logloss: number;
  map_side_only_brier: number;
  elo_plus_first_selection_logloss: number;
  elo_plus_first_selection_brier: number;
  elo_plus_first_selection_accuracy: number;
  pre_draft_only_logloss?: number;
  pre_draft_only_brier?: number;
  pre_draft_only_accuracy?: number;
  paired_vs_predraft_ci95?: [number, number];
  draftedge_full_logloss: number;
  draftedge_full_brier: number;
  draftedge_holdout_accuracy: number;
  outcome_ece?: number;
  calibration_bins?: OutcomeCalibrationBin[];
  paired_logloss_diff_ci95?: [number, number];
  paired_logloss_diff_method?: string;
  bootstrap_ensemble_logloss?: number;
  bootstrap_ensemble_brier?: number;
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
    median_gd14_clock_delta_sec?: number;
    aliases_merged?: number;
  };
  role_inference: { players_inferred: number };
  backtest_2025_h2?: {
    eval_window: string;
    next_action_prediction: {
      patch_meta_only: PolicyMetrics;
      patch_meta_fitted?: PolicyMetrics;
      patch_meta_open_role?: PolicyMetrics;
      team_habit_only: PolicyMetrics;
      draftedge_full: PolicyMetrics;
    };
    ban_rerank_benchmark?: BanRerankBenchmark;
    early_macro_backtest?: EarlyMacroBacktestBundle;
    outcome_draft_edge_model?: OutcomeSliceMetrics & {
      train_games_2025_h1?: number;
      val_games_2025_h2?: number;
    };
  };
  backtest_2026: {
    eval_start_date: string;
    next_action_prediction: {
      patch_meta_only: PolicyMetrics;
      patch_meta_fitted?: PolicyMetrics;
      patch_meta_open_role?: PolicyMetrics;
      team_habit_only: PolicyMetrics;
      draftedge_full: PolicyMetrics;
    };
    ban_rerank_benchmark?: BanRerankBenchmark;
    feature_ablation?: FeatureAblationEntry[];
    early_macro_backtest?: EarlyMacroBacktestBundle;
    outcome_draft_edge_model: {
      train_games_pre2026: number;
      holdout_games_2026: number;
      coinflip_50_logloss: number;
      coinflip_50_brier: number;
      map_side_only_logloss: number;
      map_side_only_brier: number;
      elo_plus_first_selection_logloss: number;
      elo_plus_first_selection_brier: number;
      elo_plus_first_selection_accuracy?: number;
      pre_draft_only_logloss?: number;
      pre_draft_only_brier?: number;
      pre_draft_only_accuracy?: number;
      paired_vs_predraft_ci95?: [number, number];
      draftedge_full_logloss: number;
      draftedge_full_brier: number;
      draftedge_holdout_accuracy: number;
      outcome_ece?: number;
      calibration_bins?: OutcomeCalibrationBin[];
      paired_logloss_diff_ci95?: [number, number];
      paired_logloss_diff_method?: string;
      bootstrap_b?: number;
      bootstrap_ensemble_logloss?: number;
      bootstrap_ensemble_brier?: number;
      bootstrap_mean_ci90_width_pp?: number;
      bootstrap_max_symmetry_error?: number;
      tier1_2026?: OutcomeSliceMetrics;
      max_symmetry_error: number;
      symmetric_zero_intercept: boolean;
      non_negative_monotonic?: boolean;
      decoupled_blue_share_2026?: number;
      note_collinearity: string;
    };
  };
  parity_vectors?: ParityVector[];
}

export interface DraftTurnSlot {
  seq: number;
  phase: 1 | 2;
  type: "ban" | "pick";
  orderSlot: "FP" | "SP";
  label: string;
  teamId: string;
}

export interface FearlessBurnRecord {
  champion: string;
  gameNumber: number;
  teamId: string;
  role?: Role;
  /** Copied from the series plan for a rehearsal: this game was not really played. */
  planned?: boolean;
}

export interface Bo5GamePlan {
  gameNumber: 1 | 2 | 3 | 4 | 5;
  ourPicks: Partial<Record<Role, string>>;
  oppExpected: Partial<Record<Role, string>>;
  ourMapSide?: MapSide;
  ourIsFirstPick?: boolean;
  notes: string;
  /** Finished in the live series: the picks are results, so nothing may change them. */
  played?: boolean;
}
