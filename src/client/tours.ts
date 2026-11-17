// Tours for the in-game guide (build/07 sections 8.2, 8.3). All are once per browser. The two trial
// guides have separate IDs, so dismissing one never suppresses the other (build/11 Q-12).

import { blackoutRoundCount, type PrivateState, type PublicState } from '../shared/protocol.js';
import type { Coach, CoachStep, Tour } from './coach.js';
import type { HudGuide } from './hud.js';
import { accusationsNeeded, canPlay, codename, isIcebreaker, isSeated, livingSeats } from './hud-model.js';
import { escapeHtml, plural } from './dom.js';
import type { Rect } from './scene/types.js';

export interface GuideState {
  pub: PublicState;
  priv: PrivateState;
}

export const TOUR_IDS = Object.freeze([
  'intro',
  'challenge',
  'blackout-infiltrator',
  'blackout-guardian',
  'blackout-examiner',
  'blackout-hunter',
  'lights_on',
  'day-status-vote',
  'day-discussion',
  'day-accuse',
  'day-trial-accused',
  'day-trial-observer',
  'day-vote',
] as const);
export type TourId = (typeof TOUR_IDS)[number];

export class TourGuide implements HudGuide {
  constructor(
    private readonly doc: Document,
    private readonly coach: Coach,
    private readonly current: () => GuideState | null,
    private readonly rectOf: (seat: number) => Rect | null,
    /** Table mode (build/15): the thumbs and challenge controls sit on the characters. */
    private readonly atTable?: () => boolean,
  ) {}

  private tableMode(): boolean {
    return this.atTable?.() === true;
  }

  private character(seat: number | null | undefined): (() => Rect | null) | null {
    if (seat === null || seat === undefined) return null;
    return () => this.rectOf(seat);
  }

  private name(pub: PublicState, seat: number | null | undefined): string {
    return escapeHtml(codename(pub, seat));
  }

  stop(): void {
    this.coach.stop();
  }

  identityHidden(_pub: PublicState, priv: PrivateState): void {
    if (!isSeated(priv)) return;
    this.coach.run({
      id: 'intro',
      once: true,
      steps: [
        {
          target: '#role-card',
          title: 'Your role card',
          html: 'Your role sits here: its sign, its name and your codename. Hover it to read who you are, what you look like and your team, or click it to keep that open. <b>Find me</b> swings the camera back to your character whenever you lose it, and <b>Show my card</b> brings your role card back.',
        },
        {
          target: this.character(priv.yourSeat),
          title: 'This is you',
          html: 'The golden arrow, the glowing ring and the <b>YOU</b> tag mark your character. Nobody else sees them. Drag on the scene to look around, scroll to zoom.',
        },
        {
          target: '#action',
          title: 'What to do right now',
          html: 'This panel always says what you can do in the current phase, and shows what you have chosen. Check it whenever the phase pill in the top bar changes.',
        },
      ],
    });
  }

  challengeCall(pub: PublicState, priv: PrivateState): void {
    const challenge = pub.challenge;
    if (challenge === null || !canPlay(pub, priv)) return;
    const holderSeat = challenge.holderSeat;
    const holder = this.name(pub, holderSeat);
    const atTable = this.tableMode();
    const mine = holderSeat === priv.yourSeat;
    const html = mine
      ? `Your message is out, and anyone who wants to answer it right now can raise a hand. The hands go up together when the clock runs out; then you <b>give the floor</b> to one of them${atTable ? ' with the button over their head' : ''} or <b>keep it</b>, in front of everyone. Refusing someone you just accused can look like you are afraid of the answer.`
      : `${holder}'s message is out. To answer it right now, out of turn, ${atTable ? 'press <b>✋ Challenge</b> under the message' : 'press <b>Raise hand</b> here'} (or <b>C</b>). The hands go up together when the clock runs out, then ${holder} gives the floor to one of them or keeps it. The one chosen gets ${pub.config.challengeSeconds} seconds. You get <b>one challenge a day</b>, and the next speaker cannot challenge, since their turn is coming anyway.`;
    this.coach.run({
      id: 'challenge',
      once: true,
      valid: () => {
        const state = this.current();
        return state !== null && state.pub.challenge?.stage === 'call';
      },
      steps: [{ target: atTable && !mine ? '.bubble-challenge:not([hidden])' : '#action', title: 'Challenge', html }],
    });
  }

  phaseChanged(pub: PublicState, priv: PrivateState): void {
    this.coach.cancelPending();
    if (!canPlay(pub, priv)) return;
    const tour = this.phaseTour(pub, priv);
    if (tour !== null) this.coach.run(tour);
  }

  private stillIn(phase: PublicState['phase']): () => boolean {
    return () => this.current()?.pub.phase === phase;
  }

  /** The tour for a phase, or null. Exposed for tests. */
  phaseTour(pub: PublicState, priv: PrivateState): Tour | null {
    const me = priv.yourSeat;
    const living = livingSeats(pub);
    const firstOther = living.find((seat) => seat !== me);
    switch (pub.phase) {
      case 'blackout':
        return this.blackoutTour(pub, priv);
      case 'lights_on':
        return {
          id: 'lights_on',
          once: true,
          valid: this.stillIn('lights_on'),
          steps: [
            {
              target: '#narration:not([hidden])',
              title: 'The Narrator speaks',
              html: `The result of every blackout and every verdict is announced here. Eliminated roles stay hidden until game over.${pub.config.statusReports ? ' From Day 2, a morning majority can request the remaining team counts, up to twice per game.' : ''}`,
            },
          ],
        };
      case 'day_status_vote':
        return {
          id: 'day-status-vote',
          once: true,
          valid: this.stillIn('day_status_vote'),
          steps: [
            {
              target: '#action',
              title: 'Request a status report?',
              html: 'Raise your hand to request the remaining Hunter and Infiltrator counts. Your hand is visible to everyone and can be lowered before time runs out. More than half of all living players must agree. The table gets <b>two reports for the entire game</b>; a failed request spends nothing.',
            },
          ],
        };
      case 'day_discussion': {
        const steps: CoachStep[] = [];
        if (isIcebreaker(pub)) {
          steps.push({
            target: '#action',
            title: 'The ice breaker',
            html:
              priv.role === 'infiltrator'
                ? 'Day 1 opens with one question from the Narrator, and everyone answers it on their turn before the discussion. It is about <b>life as an AI</b>, so the machines answer from experience and you have to <b>make your answer up</b>. Sound like a real AI, and remember what you said.'
                : 'Day 1 opens with one question from the Narrator, and everyone answers it on their turn before the discussion. It is about <b>ordinary human life</b>, so the AI in disguise have to <b>make their answers up</b>. Listen for answers that are too neat, too generic or oddly vague.',
          });
        }
        steps.push(
          {
            target: () => {
              const speaker = this.current()?.pub.currentSpeakerSeat ?? null;
              const rect = speaker !== null ? this.rectOf(speaker) : null;
              return rect ?? this.doc.getElementById('phase');
            },
            title: 'Whose turn it is',
            html: 'The banner at the top names who is typing and counts the people left until your turn. Whoever is typing gets a gold name tag, a gold ring and a <b>• • •</b> bubble. Every remaining player speaks once per round, in seat order, and the clock counts down their turn.',
          },
          {
            target: '#compose',
            title: 'How to speak',
            html: 'Type here <b>any time</b>. On <b>your turn</b> the edges of the screen turn red and this box glows gold; that is the only time <b>Send</b> works. The table sees your message <b>when your turn ends</b>, not when you press Send, and until then you can edit it and send again. Tick <b>Send what I typed when time runs out</b> to have the box go out by itself. Punctuation disappears as you type; only dots stay.',
          },
          this.tableMode()
            ? {
                target: '.bubble-actions:not([hidden])',
                title: 'Thumbs up and thumbs down',
                html: 'React silently to the latest message with the thumbs under it. Public reactions appear together after a short interval and stay up until the next message appears. Watch who agrees and who disagrees. You can move the thumbs to the action panel in Settings.',
              }
            : {
                target: '#action .btns',
                title: 'Thumbs up and thumbs down',
                html: 'React silently to whoever is speaking with a thumbs up or thumbs down. Public reactions appear together after a short interval and stay up until the next message appears. Watch who agrees and who disagrees.',
              },
          {
            target: '#help',
            title: 'Lost?',
            html: 'The <b>?</b> button reopens the full tutorial at any time. That is the end of the guide for this phase.',
          },
        );
        return { id: 'day-discussion', once: true, valid: this.stillIn('day_discussion'), steps };
      }
      case 'day_accuse': {
        const { needed, others } = accusationsNeeded(pub);
        return {
          id: 'day-accuse',
          once: true,
          valid: this.stillIn('day_accuse'),
          steps: [
            {
              target: this.character(firstOther),
              title: 'Accuse everyone you suspect',
              html: 'Click <b>every</b> player you think is on the other side; an orange ring marks each one. Click again to clear. You judge the whole table, not just one person.',
              doneWhen: () => (this.current()?.priv.yourAccusations.length ?? 0) > 0,
            },
            {
              target: '#action',
              title: 'A majority means a trial',
              html: `Anyone accused by <b>${needed} of the other ${others}</b> players stands trial. When the clock runs out every accusation is shown, so accusing says something about you too. Nobody reaching a majority means no trial and no elimination today.`,
            },
          ],
        };
      }
      case 'day_trial':
        if (me !== null && pub.suspects.includes(me)) {
          return {
            id: 'day-trial-accused',
            once: true,
            valid: this.stillIn('day_trial'),
            steps: [
              {
                target: '#compose',
                title: 'You are on trial',
                html: 'You were accused by a majority. Draft your defence here and press <b>Send</b> when your turn comes. You get <b>one turn</b>, revealed when it ends. Then the table votes among the accused. Make it count.',
              },
            ],
          };
        }
        return {
          id: 'day-trial-observer',
          once: true,
          valid: this.stillIn('day_trial'),
          steps: [
            {
              target: this.character(pub.suspects[0]) ?? '#action',
              title: 'The accused defend themselves',
              html: 'Each player on trial (white ring) gets one speaking turn to defend themselves. Only they can talk now. React with a thumbs up or thumbs down, and listen for what does not add up. When the last defence is in, you vote among the accused.',
            },
          ],
        };
      case 'day_vote': {
        const onlyMe = me !== null && pub.suspects.length === 1 && pub.suspects[0] === me;
        return {
          id: 'day-vote',
          once: true,
          valid: this.stillIn('day_vote'),
          steps: [
            {
              target: '#action',
              title: onlyMe ? 'The table decides' : 'The final vote',
              html: onlyMe
                ? 'You are the only player on trial. <b>You cannot vote for yourself</b>, so you keep your hand down. The other players decide whether to eliminate you.'
                : 'A <b>show of hands</b>. The Narrator calls the accused one at a time and asks whether you vote to eliminate them. Press <b>Yes, raise my hand</b> or <b>No</b> here. <b>You cannot vote for yourself</b>, even if you are on trial.',
              ...(onlyMe ? {} : { doneWhen: () => (this.current()?.priv.yourVote ?? null) !== null }),
            },
            {
              target: '#action',
              title: 'Hands up',
              html: 'When the clock runs out, every hand for that player <b>goes up together</b>. You have <b>one vote</b>: a hand raised for someone stays your vote for the day. The most raised hands is eliminated; their role stays hidden until game over. A <b>tie eliminates nobody</b>.',
            },
          ],
        };
      }
      default:
        return null;
    }
  }

  private blackoutTour(pub: PublicState, priv: PrivateState): Tour | null {
    const me = priv.yourSeat;
    const valid = this.stillIn('blackout');
    const living = livingSeats(pub);
    const hasTarget = (): boolean => (this.current()?.priv.blackoutTarget ?? null) !== null;
    if (priv.role === 'infiltrator') {
      const partners = priv.blackoutPartners;
      const target = living.find((seat) => seat !== me && !partners.includes(seat));
      const mm = priv.isMastermind;
      const mmName = priv.blackoutMastermindSeat !== null ? this.name(pub, priv.blackoutMastermindSeat) : 'The Mastermind';
      const rounds = blackoutRoundCount(pub.config);
      const tryIt = target === undefined ? '' : `Try it on <b>${this.name(pub, target)}</b> or anyone else. `;
      const steps: CoachStep[] = [
        {
          target: this.character(target),
          title: mm ? 'How to erase' : 'How to suggest',
          html: mm
            ? `You are the <b>Mastermind</b>: only you can erase. Click an AI, or their name in the panel, then press the red <b>Erase</b> button. ${tryIt}A red ring marks your selection; <b>Cancel erase</b> takes it back.`
            : `<b>${mmName}</b> is the Mastermind and makes the call. Click an AI, or their name in the panel, then press <b>Suggest</b>. ${tryIt}A red ring marks your suggestion; <b>Withdraw suggestion</b> takes it back.`,
          doneWhen: hasTarget,
        },
        {
          target: '#action',
          title: 'How to talk during a blackout',
          html: `The humans never speak in the dark. <b>${mm ? 'Erase' : 'Suggest'}</b> is your only signal. Any partner\'s pick appears in this panel with their name, and the AI see nothing.`,
        },
        partners.length > 0
          ? {
              target: this.character(partners[0]),
              title: 'Your partner',
              html: `<b>${this.name(pub, partners[0])}</b> is human too; the pink ring marks every partner. You only see this during a blackout, so remember them for the day. <b>Only the player the Mastermind selects is erased</b>. If the Mastermind selects nobody, nobody is erased.`,
            }
          : {
              target: '#action .selected',
              title: 'You decide alone',
              html: 'You are the only human here, so whoever you have selected when the blackout ends is the target. Select nobody and nobody is erased.',
            },
        {
          target: '#timer',
          title: 'Take your time, but not too much',
          html: `The blackout has <b>${plural(rounds, 'signalling round')}</b> of ${pub.config.blackoutRoundSeconds} seconds. Whoever the Mastermind has selected when the final round ends is the target. The Guardian may be shielding them; if so, nobody is erased when the lights come back.`,
        },
      ];
      return { id: 'blackout-infiltrator', once: true, valid, steps };
    }
    const firstOther = living.find((seat) => seat !== me);
    if (priv.role === 'guardian') {
      return {
        id: 'blackout-guardian',
        once: true,
        valid,
        steps: [
          {
            target: this.character(firstOther),
            title: 'Shield someone',
            html: 'Click any player, yourself included, or their name in the panel, then press the green <b>Shield</b> button. A green ring marks the player you shield; <b>Cancel shield</b> takes it back. If the AI choose that player, nobody is erased when the lights come back.',
            doneWhen: hasTarget,
          },
          {
            target: '#timer',
            title: 'Before the clock runs out',
            html: 'You can change your mind until the blackout ends. Nobody is told who you shielded, not even when the lights come back.',
          },
        ],
      };
    }
    if (priv.role === 'examiner') {
      return {
        id: 'blackout-examiner',
        once: true,
        valid,
        steps: [
          {
            target: this.character(firstOther),
            title: 'Examine someone',
            html: 'Click a player to examine them this blackout. A blue ring marks your suspect.',
            doneWhen: hasTarget,
          },
          {
            target: '#role-card',
            title: 'The answer comes with the lights',
            html: 'You learn whether they are human or AI. Since every AI here is in disguise, that also tells you which side they are on. Results collect on your role card.',
          },
        ],
      };
    }
    return {
      id: 'blackout-hunter',
      once: true,
      valid,
      steps: [
        {
          target: '#phase',
          title: 'Blackout: you wait in the dark',
          html: 'There is nothing for you to click. The AI are silently choosing a target; any Guardian or Examiner still at the table is at work. Use the time to plan what you will say by day.',
        },
      ],
    };
  }
}
