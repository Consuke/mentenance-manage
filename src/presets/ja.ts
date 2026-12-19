/**
 * 交換・点検の目安プリセット。タスク作成時に値をコピーして使う（以後は普通のタスクとして自由に直せる）。
 * 出典を確認できた値だけ初期値に入れる。製品ごとに違うものは間隔を空欄にして、説明書の値を入れてもらう。
 */
import type { IntervalUnit, ScheduleMode } from "../lib/schedule";

export interface Preset {
  key: string;
  title: string;
  category: string;
  intervalValue: number | null;
  intervalUnit: IntervalUnit | null;
  scheduleMode: ScheduleMode;
  /** 目安の説明（編集画面に出す） */
  note: string;
  sourceUrl?: string;
  sourceLabel?: string;
}

export const PRESETS: Preset[] = [
  {
    key: "aircon-filter",
    title: "エアコンのフィルター掃除",
    category: "空調",
    intervalValue: 2,
    intervalUnit: "week",
    scheduleMode: "from_last_done",
    note: "冷暖房を使う時期は2週間に1回（メーカーの案内より）",
    sourceUrl: "https://panasonic.jp/life/air/170010.html",
    sourceLabel: "パナソニック",
  },
  {
    key: "smoke-alarm-test",
    title: "火災警報器のテスト",
    category: "防災",
    intervalValue: 6,
    intervalUnit: "month",
    scheduleMode: "from_last_done",
    note: "少なくとも半年に1回は点検（東京消防庁）",
    sourceUrl: "https://www.tfd.metro.tokyo.lg.jp/kouhyou/kts/kts_63/kts05.html",
    sourceLabel: "東京消防庁",
  },
  {
    key: "smoke-alarm-replace",
    title: "火災警報器の本体交換",
    category: "防災",
    intervalValue: 10,
    intervalUnit: "year",
    scheduleMode: "from_last_done",
    note: "設置から10年で交換（東京消防庁）。「最後にやった日」に設置日を入れてください",
    sourceUrl: "https://www.tfd.metro.tokyo.lg.jp/kouhyou/kts/kts_63/kts05.html",
    sourceLabel: "東京消防庁",
  },
  {
    key: "water-filter",
    title: "浄水器のカートリッジ交換",
    category: "水まわり",
    intervalValue: null,
    intervalUnit: "month",
    scheduleMode: "from_last_done",
    note: "製品ごとに違います。説明書の値を入れてください",
  },
  {
    key: "range-hood-filter",
    title: "換気扇フィルターの交換",
    category: "キッチン",
    intervalValue: null,
    intervalUnit: "month",
    scheduleMode: "from_last_done",
    note: "製品ごとに違います。説明書の値を入れてください",
  },
  {
    key: "bath-drain",
    title: "お風呂の排水口掃除",
    category: "水まわり",
    intervalValue: null,
    intervalUnit: "week",
    scheduleMode: "from_last_done",
    note: "目安は未調査です。ご家庭に合う間隔を入れてください",
  },
  {
    key: "washer-tub",
    title: "洗濯槽の掃除",
    category: "水まわり",
    intervalValue: null,
    intervalUnit: "month",
    scheduleMode: "from_last_done",
    note: "説明書の値を入れてください",
  },
  {
    key: "air-inlet-filter",
    title: "給気口フィルターの交換",
    category: "空調",
    intervalValue: null,
    intervalUnit: "month",
    scheduleMode: "from_last_done",
    note: "説明書の値を入れてください",
  },
  {
    key: "toothbrush",
    title: "歯ブラシの交換",
    category: "日用品",
    intervalValue: null,
    intervalUnit: "month",
    scheduleMode: "from_last_done",
    note: "ご自分に合う間隔を入れてください",
  },
];

export function findPreset(key: string | null | undefined): Preset | undefined {
  return key ? PRESETS.find((p) => p.key === key) : undefined;
}
