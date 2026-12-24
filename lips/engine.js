// 입술 엔진. 얼굴 결과를 한 장씩 넣으면 말을 잘라 주고, 가르친 말은 바로, 처음 보는 말은 짐작으로 돌려준다.
import { lipFrame } from './features.js';
import { Segmenter } from './segment.js';
import { PhraseBook, makeSample } from './phrases.js';
import { VisemeModel } from './visemes.js';
import { sameLips } from './hangul.js';
import { buildSentencePrompt, parseCandidates, rankCandidates } from './sentence.js';

/** @typedef {import('./features.js').FaceFrame} FaceFrame */
/** @typedef {import('./segment.js').Utterance} Utterance */
/** @typedef {import('./visemes.js').VisemeStream} VisemeStream */
/** @typedef {{state:'waiting'|'moving'|'done', motion:number, face:boolean, utterance?:Utterance, ignored?:import('./segment.js').UtteranceKind}} LipsEvent
 *   utterance: 말 한 번이 끝났다. ignored: 끝났지만 말이 아니다(smile, chew, long, small). */

export class LipsEngine {
  /** @param {{segment?:Partial<typeof import('./segment.js').SEGMENT_DEFAULTS>, sure?:number, ask?:number}} [options] */
  constructor(options = {}) {
    this.options = options;
    this.segmenter = new Segmenter(options.segment);
    this.book = new PhraseBook(options);
    this.visemes = new VisemeModel();
    this.vowelMode = false;
  }

  /**
   * 카메라 한 장마다 부른다.
   * @param {FaceFrame|null} face
   * @returns {LipsEvent}
   */
  push(face) {
    const frame = face && lipFrame(face), r = this.segmenter.push(frame);
    return this.#event({ state: r.state, motion: r.motion, face: !!frame }, r.utterance);
  }

  /** 손을 떼거나 단추를 놓아 말을 끝낼 때 부른다. @returns {LipsEvent} */
  finish() {
    const utterance = this.segmenter.finish();
    return this.#event({ state: utterance ? 'done' : 'waiting', motion: 0, face: true }, utterance ?? undefined);
  }

  /** @param {LipsEvent} event @param {Utterance} [u] @returns {LipsEvent} */
  #event(event, u) {
    if (!u) return event;
    return u.kind === 'speech' || (this.vowelMode && u.kind !== 'long') ? { ...event, utterance: u } : { ...event, ignored: u.kind };
  }

  /** 모음을 따라 할 때 켠다. 입을 다물 때까지 한 번으로 보고, 움직임이 단순해도 버리지 않는다. */
  setVowelMode(/** @type {boolean} */ on) {
    this.vowelMode = on;
    this.segmenter.options.hold = on;
    this.segmenter.reset();
  }

  /** 하던 말을 버리고 처음부터 기다린다 */
  reset() { this.segmenter.reset(); }

  /** 말 하나를 한 번 가르친다. 말마다 3~5번이 좋다. */
  enrol(/** @type {string} */ text, /** @type {Utterance} */ utterance) {
    this.book.add(text, makeSample(utterance.frames));
    this.#relearn();
  }

  /** 씹기, 웃기처럼 말이 아닌 움직임을 가르친다 */
  enrolOther(/** @type {Utterance} */ utterance) { this.book.addOther(makeSample(utterance.frames)); }
  undo(/** @type {string} */ text) { this.book.undo(text); this.#relearn(); }
  remove(/** @type {string} */ text) { this.book.remove(text); this.#relearn(); }
  recognise(/** @type {Utterance} */ utterance) { return this.book.recognise(makeSample(utterance.frames)); }
  advice() { return this.book.advice(); }
  /** 이 글과 입 모양 순서가 같은, 이미 가르친 말. 가르치기 전에 물어보면 좋다. */
  twinsOf(/** @type {string} */ text) { return this.book.texts().filter((t) => t !== text && sameLips(t, text)); }

  calibrateVowel(/** @type {import('./hangul.js').VisemeId} */ id, /** @type {Utterance} */ utterance) { this.visemes.addVowel(id, makeSample(utterance.frames)); }
  /** 모음 일곱 개를 다 봤는지 */
  canGuess() { return this.visemes.missing().length === 0; }
  /** @returns {VisemeStream} */
  read(/** @type {Utterance} */ utterance) { return this.visemes.read(utterance.frames); }
  prompt(/** @type {VisemeStream} */ stream, /** @type {import('./sentence.js').KitchenContext} */ context = {}) { return buildSentencePrompt(stream, context); }
  /** Claude의 답을 본 입 모양에 맞춰 다시 채점한다 */
  guess(/** @type {VisemeStream} */ stream, /** @type {string} */ reply) { return rankCandidates(stream, parseCandidates(reply)); }

  #relearn() {
    this.visemes.clearPhrases();
    for (const p of this.book.phrases) for (const s of p.samples) this.visemes.addPhrase(p.text, s);
  }

  toJSON() { return { version: 1, book: this.book, visemes: this.visemes }; }

  /** 망가진 것이면 오류를 낸다. 화면에서는 restore를 쓰면 편하다. @param {any} saved JSON.parse한 값 @param {ConstructorParameters<typeof LipsEngine>[0]} [options] */
  static from(saved, options) {
    if (saved?.version !== 1) throw new Error('저장한 입 모양의 형식이 달라요');
    const engine = new LipsEngine(options);
    engine.book = PhraseBook.from(saved.book, options);
    engine.visemes = VisemeModel.from(saved.visemes);
    engine.#relearn();
    return engine;
  }

  /**
   * 저장해 둔 것으로 엔진을 연다. 망가졌어도 멈추지 않고 새 엔진을 주며, 무슨 일이 있었는지 알려 준다.
   * @param {unknown} saved 저장한 글이나 JSON.parse한 값. 없으면 null
   * @param {ConstructorParameters<typeof LipsEngine>[0]} [options]
   * @returns {{engine:LipsEngine, status:'ok'|'empty'|'damaged', message:string|null}} message는 damaged일 때만 있다
   */
  static restore(saved, options) {
    if (saved === null || saved === undefined || saved === '') return { engine: new LipsEngine(options), status: 'empty', message: null };
    try {
      return { engine: LipsEngine.from(typeof saved === 'string' ? JSON.parse(saved) : saved, options), status: 'ok', message: null };
    } catch {
      return { engine: new LipsEngine(options), status: 'damaged', message: '저장한 입 모양을 읽지 못해서 처음부터 시작해요. 말을 다시 가르쳐 주세요.' };
    }
  }
}
