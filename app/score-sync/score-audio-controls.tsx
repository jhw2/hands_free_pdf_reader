"use client";
import { useLanguage } from "../../lib/use-language";
import type { useScoreAudio } from "./use-score-audio";
import type { NotationMeasure } from "./notation";
import PlaybackSpeed from "./playback-speed";
import MeasureLoopControl from "./measure-loop";
import styles from "./score-sync.module.css";
type Audio = ReturnType<typeof useScoreAudio>;

function ScorePartPicker({ audio, busy }: { audio: Audio; busy: boolean }) {
  const { t }=useLanguage();
  if(audio.partCount<=1)return null;
  const disabled=busy || !audio.measures.length;
  return <label className={styles.partPicker}>
    <span>{t("파트")}</span>
    <select data-analytics-change="score_audio_part_change" title={t("파트")} value={audio.part ?? "all"} disabled={disabled} onChange={event=>audio.changePart(event.target.value==="all" ? null : Number(event.target.value))}>
      <option value="all">{t("전체 파트")}</option>
      {Array.from({length:audio.partCount},(_,part)=><option key={part} value={part}>{t(audio.guitarParts ? "기타 {number}" : "파트 {number}",{number:part+1})}</option>)}
    </select>
  </label>;
}

export function ScoreAudioTransport({ audio, measures, busy, onOpen }: { audio: Audio; measures: NotationMeasure[]; busy: boolean; onOpen:()=>void }) {
  const { t }=useLanguage();const disabled=busy || !measures.length;
  return <div className={styles.transport}>
    <button className={styles.playButton} data-analytics-click="score_audio_play_click" aria-label={t(audio.playing ? "일시 정지" : "재생")} disabled={disabled} onClick={audio.toggle}>
      <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">{audio.playing ? <><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></> : <path d="M8 5v14l11-7z"/>}</svg>
    </button>
    <div className={styles.nowPlaying}><strong>{measures.length ? t("{number}번 마디",{number:audio.measure+1}) : t("악보 재생")}</strong><span>{audio.countdown ? t("{seconds}초",{seconds:audio.countdown}) : audio.playing && audio.note && !("midi" in audio.note) ? t("쉼표") : measures.length ? t("전체 {count}마디",{count:measures.length}) : t("PDF 악보를 먼저 열어주세요")}</span></div>
    <ScorePartPicker audio={audio} busy={busy}/>
    <div className={styles.playbackOptions}>
      <button className={styles.repeatButton} title={t(audio.repeat ? "전체 반복 끄기" : "전체 반복 켜기")} aria-pressed={audio.repeat} aria-label={t(audio.repeat ? "전체 반복 끄기" : "전체 반복 켜기")} disabled={disabled} onClick={audio.toggleRepeat}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3"/></svg><span className={styles.optionLabel}>{t("전체 반복")}</span>
      </button>
      <MeasureLoopControl loop={audio.loop} count={measures.length} current={audio.measure+1} disabled={disabled} onOpen={onOpen} onApply={audio.applyLoop} onClear={audio.clearLoop} unavailableMessage={t("이 구간의 음표를 읽지 못했어요. 표시된 마디와 반복 순서를 확인해 주세요.")}/>
      <PlaybackSpeed rate={audio.rate} minimum={.25} disabled={disabled} onOpen={onOpen} onChange={audio.changeRate}/>
    </div>
  </div>;
}

export function ScoreAudioSettings({ audio, measures }: { audio: Audio; measures: NotationMeasure[] }) {
  const {t}=useLanguage();const available=measures.filter(m=>!m.issue).length;const drums=measures.length>0 && measures.every(m=>m.kind==="drums");
  return <div className={styles.audioSettings}>
    <p className={styles.sourceLabel} role="status">{t("읽은 마디 {read} / {total}",{read:available,total:measures.length})}</p>
    <div className={styles.settingsRow}>
      <label>{t("연주 소리")}<select disabled={drums} value={drums ? "drums" : audio.voice} onChange={e=>audio.setVoice(e.target.value as Audio["voice"])}>{drums && <option value="drums">{t("드럼")}</option>}<option value="auto">{t("악보에 맞게")}</option><option value="guitar">{t("기타")}</option><option value="bass">{t("베이스")}</option><option value="piano">{t("피아노")}</option></select></label>
      <label>{t("메트로놈")}<select value={audio.metronome ? "on" : "off"} onChange={e=>audio.setMetronome(e.target.value==="on")}><option value="off">{t("끄기")}</option><option value="on">{t("켜기")}</option></select></label>
    </div>
    <p>{t("표준 튜닝 TAB과 드럼 악보를 합성음으로 재생해요.")}</p>
    {measures.length>available && <p className={styles.audioNotice}>{t("읽지 못한 마디는 악보에 표시됩니다. 해당 마디에서는 재생이 멈춥니다.")}</p>}
  </div>;
}
