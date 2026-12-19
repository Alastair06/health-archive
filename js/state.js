/* 全局状态与临床元数据常量 */

export const STATUS_META = {
  normal: { label: "正常", cls: "st-normal", color: "#10B981" },
  borderline_high: { label: "临界偏高", cls: "st-borderline_high", color: "#F59E0B" },
  borderline_low: { label: "临界偏低", cls: "st-borderline_low", color: "#F59E0B" },
  high: { label: "偏高", cls: "st-high", color: "#EF4444" },
  low: { label: "偏低", cls: "st-low", color: "#EF4444" },
  protective_high: { label: "保护性偏高", cls: "st-protective_high", color: "#1177E4" },
  tiered_watch: { label: "分层关注", cls: "st-tiered_watch", color: "#7C3AED" },
  abnormal_qualitative: { label: "定性异常", cls: "st-abnormal_qualitative", color: "#EF4444" },
};

export const POLARITY_ZH = {
  lower_is_better: "越低越理想",
  higher_is_better: "越高越有利",
  two_sided: "双向参考区间",
};

export const COMPARE_PALETTE = ["#1177E4", "#F59E0B", "#7C3AED"];

export const ORGAN_OPTIONS = [
  "肺部",
  "甲状腺",
  "乳腺",
  "胆囊",
  "肝脏",
  "肾脏",
  "子宫",
  "胃部",
  "心脏",
  "膝关节",
  "前列腺",
  "头部",
  "骨密度",
  "其他",
];

export const state = {
  isStatic: false,
  vaultGeneratedAt: "",
  members: [],
  memberId: null,
  activeTab: "overview",
  overviewStratTab: "persistent", // "persistent" | "new_onset" | "improved"
  overviewStratExpanded: {},
  trendsSubView: "curve", // "curve" | "matrix"
  trendsFilter: "all", // "all" | "anomaly" | "pinned"
  trendsSearch: "",
  matrixOnlyAnomaly: false,
  matrixCategory: "ALL",
  matrixSearch: "",
  matrixNewestFirst: true,
  matrixFullscreen: false,
  selectedCode: "",
  selectedOrgan: "",
  selectedBodyOrganId: "",
  body3dMode: "checkup", // "checkup" | "running" | "strength"
  body3dSportPanelTab: "plan", // "plan" | "detail"
  selectedSportZoneId: "",
  selectedPlanItemId: "",
  selectedReliefScenarioId: "",
  body3dLayerMode: "xray",
  body3dShowAcupoints: false,
  overview: null,
  body3d: null,
  trends: null,
  matrix: null,
  imaging: null,
  inbox: null,
  reports: [],
  activeDraft: null,
  viewerPageIdx: 0,
  viewerZoom: 1.0,
  manualRows: [{ indicator_code: "UA", raw_value_text: "", raw_unit: "", ref_text: "", note: "" }],
  manualImagings: [],
  editingRecordId: null,
  charts: {},
  observers: [],
};

export const m3State = {
  compareCodes: [],
  compareMode: "raw", // "raw" | "pct"
  insightScope: "multi_year_trend",
  insightDept: "",
  activeInsight: null,
  insightsHistory: [],
};
