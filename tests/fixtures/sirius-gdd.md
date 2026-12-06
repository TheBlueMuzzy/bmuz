# Sirius Smugglers — Game Design Document

The one design document for this game: 14 chapters, each marked empty, loose, chosen, worked out or built. BMUZ writes between its marks (<!-- bmuz … -->); anything you write outside them is yours and is always kept, and if you change BMUZ's text, your version is kept too.

## Part 1 · The concept (one page)

### 1 · The Feelings
*the one or two feelings that are this game · how we'll know a player feels them · what it deliberately won't have*

Level: chosen
<!-- bmuz 1 · 36d29dcc -->
**The feeling:** the challenge of outthinking everyone ("think 2-4 turns ahead") — challenge: planning moves that also steer the Space Force; and the drama of a cat-and-mouse chase — drama: steering the Space Force onto a rival instead of you
**We'll know when:** players pause to count where the Space Force will land before they move, and the table groans or laughs when it lands on someone else's Evidence
**Not this game:** a hidden traitor; the Undercover Agent mode is abandoned
<!-- /bmuz 1 -->

### 2 · The 3 Pillars
*three rules that settle arguments*

Level: chosen
<!-- bmuz 2 · 3fcf5d83 -->
- **Fast & Simple**: 2 of 3 actions a turn, one contract wins, done in 15-35 minutes. When we argue about adding a rule or step, it says keep turns short and the rules light.
- **Steer the Heat**: every Shuttle and Hypergate also moves the Space Force, so each move is a chance to point it at a rival. When we argue about movement or the Space Force, it says the player must always be able to see and plan where it goes.
- **Hidden Deals**: secret hands and face-down cards on the Planets; peeking, swapping and bluffing about what's where. When we argue about what to show on screen, it says keep each player's cards and the Planet cards hidden unless a rule reveals them.
<!-- /bmuz 2 -->

### 3 · The Pitch
*the game in 3–5 lines written to "you" · one line · the familiar part and the new part*

Level: chosen
<!-- bmuz 3 · 1d98f558 -->
You're a smuggler new to the Sirius system, out to make your name with one big score.
You hop between 12 Planets by Shuttle and Hypergate, bartering for the right Contraband.
Every trade leaves Evidence behind, and the Space Force follows every move you make.
So you lead them onto your rivals' trail instead of yours.
Fill one Contract and you win, or be the cleanest smuggler left when someone else gets caught.
**One line:** Race rival smugglers to fill one secret contract while you steer the Space Force onto their trail
<!-- /bmuz 3 -->

### 4 · The Core Loop
*what you do over and over, in plain words*

Level: chosen
<!-- bmuz 4 · 7662e7a8 -->
**You pick 2 of your 3 actions to move and barter, then the Space Force follows your move, so you can gather the right Contraband for a Contract while the heat lands on someone else**
- **Most often:** Barter
- **Each step:** the Space Force and your locked action are in the way; you Shuttle, Hypergate or Barter; you get a new card (or the Contract), and the Space Force moves toward or away from rivals' Evidence
<!-- /bmuz 4 -->

### 5 · Platform & Play Structure
*where it's played first · solo, together, online, by turns, against the computer*

Level: chosen
<!-- bmuz 5 · 97834169 -->
- **Where:** at a computer in a web browser (GitHub Pages), and someone on a phone can open it too
- **First:** computer; the phone might need too much extra tech
- **Who plays:** on one computer against the computer; online against friends or the computer
- **The computer as opponent:** yes, and it has to be good
<!-- /bmuz 5 -->

### 6 · Scope
*must / should / could / won't · effort vs impact · the vertical slice*

Level: chosen
<!-- bmuz 6 · 9b8ad395 -->
**Must:** The rules as written (with the Booster rule: shuttle gains 1, spend any number for +1 Planet each, the Space Force still moves 1, a Booster spent on a Hypergate sends the Space Force out the opposite Hypergate) · Online play with friends (and the computer) · Space Force preview (see where it will land before you move) · Traps
**Should:** Computer opponent (a good one)
**Could:** Tutorial with progressive hints
**Won't:** Asymmetrical powers (everyone plays the same rules: keeps it Fast & Simple) · Player aid (the screen shows card abilities and where the Space Force goes) · Booster on Evidence capture (an old test rule, dropped) · Undercover Agent mode ("it just doesn't work. i'm abandoning it")
**Smallest version that still gives "the challenge of outthinking everyone, and the drama of a cat-and-mouse chase":** the vertical slice below
**Someday platforms:** phones eventually; if this goes well, a Unity version on Steam someday

| Idea | MoSCoW | Effort | Impact | Box |
|---|---|---|---|---|
| The rules as written | Must | High (the whole rules engine: Planets, Hypergates, Space Force, 10 card abilities, two ways to win) | High | Big project |
| Online play with friends | Must | High (a game server, rooms, each player's hand kept secret) | High | Big project |
| Space Force preview | Must | Low (the rules engine already works out its move; draw it on the board) | High | Quick win |
| Traps | Must | Low (one more card type, the art already exists) | High | Quick win |
| Computer opponent (a good one) | Should | High (it has to plan ahead and bluff with hidden cards) | High | Big project |
| Tutorial with progressive hints | Could | High (scripted lessons and hints, best built after playtests) | Low | Avoid for now |
| Asymmetrical powers | Won't | High | Low | Avoid |
| Player aid | Won't | Low | Low | Fill-in |
| Booster on Evidence capture | Won't | Low | Low | Fill-in |

**Vertical slice:**
- The full board: 12 Planets, the random Hypergate links and the cards dealt face down
- 2 players on one computer: you against a simple stand-in computer player, so your hand stays hidden
- Your turn: pick 2 of 3 actions (Shuttle, Hypergate, Barter), with last turn's second action locked
- Boosters, with your Booster rule: spend for +1 Planet each, one spent on a Hypergate sends the Space Force out the other one
- The Space Force following every move, with the preview showing where it will land and whose Evidence it grabs
- Evidence: placing it, recovering it, the Space Force collecting it
- Both ways to win: fill a Contract, or be the cleanest smuggler when someone is caught
- 3 Contraband abilities that steer the heat: Inside Man, Framed, Chartered Ship
- Traps
- Not yet: the other 7 Contraband abilities, online play, the good computer opponent, 3-4 players, the tutorial
<!-- /bmuz 6 -->

### 7 · Risks & Unknowns
*what could stop it being great · what needs research or a sketch*

Level: chosen
<!-- bmuz 7 · 75b2403f -->
- The Undercover Agent mode detracted from the core game (it's cut)
- A good computer opponent is hard when hands and Planet cards are hidden
- Online play must keep each hand secret from the others
- Space Force edge cases still open (straight across the sun, High Alert direction)
- The 12 Planets, Hypergate links and Contract recipes aren't written down yet (the board is in an unread PDF)
- The 12-Planet board has to stay readable on a smaller screen
- Open: What worries you most about the game on a screen compared with at a table?
- Needs research: How digital board games build computer players that handle hidden cards
- Needs research: How to run online rooms that keep each player's hand secret
- Needs research: How digital board games show a rival's move so you can follow it
<!-- /bmuz 7 -->

## Part 2 · The game

### 8 · Rulebook
*overview, components, how to win, setup, the flow, each action, game end, scoring, keywords, development log*

Level: loose
<!-- bmuz 8 · 5186a045 -->
- Fixed: "1 Board" (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "10 Contract cards" (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "50 Contraband cards" (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "12 Hypergate tokens" (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "12 Booster tokens" (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "24 Evidence tokens (6/player)" (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: Also: 4 Smuggler figurines, 1 Space Force figurine, a 2nd Action ('X') token per player, 1 Cosmo token (first action), 5 optional Undercover tokens. (my reading)
- Fixed: "Without looking at them, shuffle 2 Contract cards and 10 Contraband cards together. Randomly place those cards face down around the board, one on each of the 12 Planets." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "From the Contraband deck, deal 3 Contraband cards to each player to form their hand." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Randomly place the Hypergate tokens face up on the Hypergate spots between Planets. Ensure that no Hypergates are next to their named Planet." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Place the Space Force figurine on Planet Atmo." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Each player chooses their Smuggler figurine and takes the 6 Evidence tokens of the same color. They also take the matching 2nd Action token." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Starting with that player, in clockwise order each player places their Smuggler figurine on any unoccupied non-ringed Planet." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Place the Cosmo token on any of your uncovered Action spaces. Then perform that Action." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Place your 2nd Action token on any of your uncovered Action spaces. Then perform that Action." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Pass the Cosmo token to the player on your left. Your turn is over." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Each turn you will leave one action covered by your ‘X’ token." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Move one Planet left or right and gain a Booster token." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Move one Planet left or right and discard any number of your Booster tokens. For each Booster token you discard, move an additional Planet in the same direction." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "There are only 12 Booster tokens. If the supply runs out, you do not collect one." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Choose one of the two Hypergates connected to the Planet you are on. Move to the Planet marked on that Hypergate." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Place one of your remaining Evidence tokens on this Planet." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Take the card on this Planet, and put it into your hand." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "If you already have the three correct Contraband in your hand, reveal the contract card - YOU WIN!" (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "If you don’t have the correct Contraband cards in your hand, return the contract card to that Planet FACE UP." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Place any one of the cards in your hand on the Planet face down." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Place any one of the cards in your hand on the Planet face up and then perform the ability on the card." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Whenever they land on a Planet with Evidence tokens, they collect them. If a player is on a Planet they land on, they’ll collect an Evidence token directly from them as well." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "After a player uses the Shuttle action, the Space Force will shuttle one Planet towards that player." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "They will never shuttle more than one Planet, even if the player shuttles multiple Planets by discarding their Booster tokens." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "If the Space Force and the active player are on directly opposite sides of the sun, the Space Force will not move." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "The Space Force will mimic which Hypergate the player uses on their respective Planet." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "However, any movement from using an ability on a Contraband card will not cause the Space Force to move." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "The Space Force will only collect Evidence the moment when they land on a Planet." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "If you have no more Evidence tokens to place, you do not place one." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Whenever you land on a Planet with one of your Evidence tokens, recover it." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Players do this by performing the Barter action on a Planet with a Contract card while holding the 3 matching Contraband symbols." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "The Space Force collects all 6 of at least one player’s Evidence tokens, but you have the least Evidence collected." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "The UA works for the Space Force, and so will secretly be working against the other players." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Have both Contracts in your hand." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "You cannot lose by having your Evidence tokens collected by the Space Force." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Idea: "Use a booster to prevent the Spaceforce from moving…. Or maybe the spaceforce goes out the opposite hypergate?"
- Idea: "Start on any planet that shares a color with your meeple"
- Idea: "Asymmetrical Powers"
- Idea: "Gain 1 Booster whenever any evidence token is captured"
- Idea: "IDEA: TRAPS. Players start with 2 Traps and 1 Contraband. Traps are played face down. When someone barters on a Trap, they must show it. The action is resolved and the card is discarded."
- Idea: "Comet token? Orbit token?"
- Idea: Trap card art A–H already exists in the Tabletopia and print folders. (my reading)
- Open: Your rules say the first player is whoever most recently stole something. Who goes first in the digital game?
- Open: Your rules say the player with the least Evidence collected wins when someone is arrested. What if two players tie for least?
- Open: Your Blackmail card says peek at their hand and exchange 1 card with them. Do you pick both cards, or does the other player choose what they give?
- Open: High Alert moves every Smuggler one Planet away from the Space Force. Which way does a Smuggler go who's on the Space Force's Planet, or straight across from it?
- Idea: "shared win - OR - most number of boosters (rockets)"
- Open: When two players tie for least Evidence, is it a shared win or does the most Boosters break the tie?
- Clear: you pick their card to take, and they pick a random one from you. (my reading)
- Clear: it has to check if you're using a booster first during a hypergate because it will cause the space force to go out the other direction. (my reading)
<!-- /bmuz 8 -->

### 9 · Content & Balance
*a summary and link to the content tables*

Level: loose
<!-- bmuz 9 · fb39f054 -->
- Fixed: "Blackmail - Choose another Smuggler. Peek at their hand and exchange 1 card with them." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Call In A Favor - Choose ringed or non-ringed. Swap two cards on Planets of that type." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Chartered Ship - Move 2 Planets left or right. Gain 2 Boosters if you move towards the Space Force." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Cover Your Tracks - Spend 0-6 Boosters to collect that much of your Evidence from any Planets." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Framed - Move another Smuggler’s Evidence token to this Planet and collect yours." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "High Alert - All Smugglers move one Planet away from the Space Force and lose a Booster." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Inside Man - Move the Space Force one Planet left or right. Peek at the card on that Planet." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Shady Dealings - Peek at a card on any Planet. You may exchange it with a card from your hand." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Stolen Stash - Steal 1 Booster from each Smuggler and clear your Action tokens." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: "Stowaway - Hypergate. Gain 1 Booster for each Smuggler on that Planet, including you." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: The Tabletopia card art matches this list: 10 abilities in 5 colours (R, Y, P, G, B) = 50 Contraband cards. (my reading)
- Fixed: 10 Contract card images exist, each named for a crime boss (Etyp Rowg, Veshar Keev, Anook Leshev, Nahan Salg, Muzilius Aul, Wexlain Nol, Demgin Frow, Mibdar Blod, Slevin Grex, Baxal Kalax): the images weren't looked at. (my reading)
- Open: Your rules list 10 Contraband abilities; the card spreadsheets hold older lists (Double Or Nothing, Sabotage, Spy Network…). Is the rules list the final one?
- Open: Which 3 Contraband symbols does each of the 10 Contracts need?
- Open: What are the 12 Planets' names, which are ringed, and which Planet does each Hypergate lead to? (Only Atmo is named in the rules; the board is in a PDF that wasn't read.)
<!-- /bmuz 9 -->

### 10 · Change Over Time
*what changes within a game and between games · progression · pacing*

Level: loose
<!-- bmuz 10 · 6df160e0 -->
- Fixed: Every game deals the 12 Planets' cards and the Hypergate links at random, so each board is different. (my reading)
- Open: Does anything carry over between games (stats, unlocks), or is each game on its own?
<!-- /bmuz 10 -->

## Part 3 · The digital game (starts the TDD)

### 11 · Players & Opponents
*the computer opponent's personality · online people (leaving, joining, idling) · saves, accounts*

Level: loose
<!-- bmuz 11 · fd054cf8 -->
- Open: Can you play against the computer? If so, how good should it be?
- Open: Online with other people: friends by invite code, strangers, or both?
- Clear: local against AI, online against friends/ai (my reading)
- Open: How good should the computer opponent be?
<!-- /bmuz 11 -->

### 12 · Look & Sound
*style, references, audio mood*

Level: loose
<!-- bmuz 12 · 39c54993 -->
- Fixed: "Good luck, Smuggler… You’ll need it!" (from SiriusSmugglers/Sirius Smugglers - Rules)
- Fixed: Finished card and board art exists for print and Tabletopia (Contraband, Contracts, Traps, card backs, board, sell sheet, Illustrator files): listed but not looked at yet. (my reading)
- Open: Should the digital game use your existing card and board art as it is, or a new look?
- Open: What should it sound like?
<!-- /bmuz 12 -->

### 13 · Screens & Menus
*UI style · the screen map · what the player must see (HUD) · names of things*

Level: empty
<!-- bmuz 13 · 85c8ec64 -->
open: nothing yet
<!-- /bmuz 13 -->

### 14 · Teaching
*what a new player must learn (notes in Design; the tutorial itself is built in Develop after playtests)*

Level: loose
<!-- bmuz 14 · 202bb201 -->
- Fixed: "It is often best to use the Barter action as your first action each turn, however there will be times where using Shuttle and Hypergate in the same turn is strategically better." (from SiriusSmugglers/Sirius Smugglers - Rules)
- Idea: "Create player aid cards for key elements"
- Clear: a tutorial, including progressive hints. (my reading)
- Clear: moving the space force can be done by the build (my reading)
<!-- /bmuz 14 -->

## Sketches
- S01 Space Force preview — answers: Before you move, can you see at a glance where the Space Force will go and whose Evidence it will grab?
- S02 Action picker — answers: Does picking 2 of 3 actions, with last turn's second one locked, feel quick and clear on a screen?
- S03 S03 Barter choice — answers: Are the four Barter options clear on a screen?
- S04 S04 Trap reveal — answers: Does springing a Trap feel like a moment?
- C01 Core loop — answers: does the loose loop (Shuttle / Hypergate / Barter, the Space Force following, Evidence, Traps, Contracts) feel right? CONFIRMED by Muzzy 2026-12-06 ("feels great… core loop confirmed").

## Open Questions
- Where is the digital game played first: computer, phone, or both? (Platform & Play Structure)
- Do people play together online, live or taking turns over hours, or on one screen passed around? (Platform & Play Structure)
- Each player has a secret hand: on one shared screen, how do players keep their hands hidden? (Platform & Play Structure)
- Your rules say the first player is whoever most recently stole something. Who goes first in the digital game? (Rulebook)
- Your rules say the player with the least Evidence collected wins when someone is arrested. What if two players tie for least? (Rulebook)
- Your Blackmail card says peek at their hand and exchange 1 card with them. Do you pick both cards, or does the other player choose what they give? (Rulebook)
- High Alert moves every Smuggler one Planet away from the Space Force. Which way does a Smuggler go who's on the Space Force's Planet, or straight across from it? (Rulebook)
- Is the optional Undercover Agent mode part of the digital game, later, or out? (Scope)
- What's the smallest version you'd want to play first: 2 players, or all 2-4 right away? (Scope)
- Does anything carry over between games (stats, unlocks), or is each game on its own? (Change Over Time)
- Can you play against the computer? If so, how good should it be? (Players & Opponents)
- Online with other people: friends by invite code, strangers, or both? (Players & Opponents)
- Should the digital game use your existing card and board art as it is, or a new look? (Look & Sound)
- What should it sound like? (Look & Sound)
- What worries you most about the game on a screen compared with at a table? (Risks & Unknowns)
- Your rules list 10 Contraband abilities; the card spreadsheets hold older lists (Double Or Nothing, Sabotage, Spy Network…). Is the rules list the final one? (Content & Balance)
- Which 3 Contraband symbols does each of the 10 Contracts need? (Content & Balance)
- What are the 12 Planets' names, which are ringed, and which Planet does each Hypergate lead to? (Only Atmo is named in the rules; the board is in a PDF that wasn't read.) (Content & Balance)
- When two players tie for least Evidence, is it a shared win or does the most Boosters break the tie? (Rulebook)
- How good should the computer opponent be? (Players & Opponents)
- How do digital board games build computer players that handle hidden cards?
- How do you run online rooms that keep each player's hand secret?
- How do digital board games show a rival's move so you can follow it?

## Decisions

Answered once, never asked again.
- 2026-11-15 · Boosters: shuttle gains 1; spend any number for +1 Planet each, the Space Force still moves only 1; spending a Booster on a Hypergate sends the Space Force out the opposite Hypergate (you said: "Spending a booster moves you +1 spaces, and the spaceforce always moves 1 space. You may spend any number of boosters. when you shuttle, you gain a booster. if you spend a booster when you hypergate, the spaceforce moves the opposite direction (out the other hypegate)")
- 2026-11-15 · Cut: No Booster gained when Evidence is captured (an old test rule, dropped) (you said: "I think this is a rule I was testing to reduce the sting of evidence capture, but I didn't move forward with it - it's probably an old rule.")
- 2026-11-15 · The concept (Part 1: The Feelings to Risks & Unknowns) locked in Define; Design builds on it, and every change is logged under Changes
- 2026-11-15 · You recover your Evidence when you land on or Shuttle over its Planet (with or without Boosters) (you said: "when you land on, or shuttle (with or without boost) over a planet that has your evidence, it should be picked up.")
- 2026-12-05 · PC first, not phone yet: Barter uses drag and drop (drag a hand card onto the Planet, choose face up or face down on drop), not buttons or a Next button (you said: "i expected drag and drop, not buttons since this is PC focused and not phone focused yet. the 'next' button is really clunky.")
- 2026-12-05 · Barter flow: leave an Evidence token on the Planet, then by card: Trap = revealed, its bad effect hits you, discarded, replaced by a new Contraband card from the unused deck; Contract = revealed, your Evidence returns, you gain a Booster, your action tokens clear, and holding its 3 Contraband wins; Contraband = goes to your hand, you drag any hand card to the Planet and choose face down (done) or face up (its action happens) (you said: "When my unit is on a planet, and I choose barter, first I leave an evidence token there, then, based on what that card is, 3 different things may happen. A) it's a trap. it becomes revealed, the bad thing happens to me, and the trap is discarded and a new contraband card is placed there (from the unused deck, since there are a bunch left over because only 10 of all contraband cards + 1 per player are 'in play'). B) it's a contract. it is immediately revealed, my evidence is returned to me. i gain a booster, and my action tokens are cleared (the ones that show which action, or actions I've completed this turn). However, if my hand has the correct 3 contraband in it, I win!. C) it's a contraband card. it automatically goes into my hand. i drag a card from my hand to the planet (any card). on drop, i choose face up or face down. if face down, that's it. if face up, the action on the card takes place.")

- 2026-12-06 · Evidence: you recover your Evidence the moment you land on its Planet, so a Space Force that follows you there takes only 1 (from you). If your Evidence was already there and you stayed (e.g. you Bartered), a Space Force landing there takes both: the one on the Planet and 1 from you (you said: "You are correct, but if I was already there, and I bartered and stayed there, then in a following turn the spaceforce lands on my planet, both are captured")
- 2026-12-06 · Cards on Planets turn the same way as the Planet names (you said: "they should turn the same way as the planets. that's better.")
- 2026-12-06 · Start on a Planet of your own colour, never Atmo; colours cycle green/purple/blue/orange from Atmo (your note 6; the cycle is my reading of the board)
- 2026-12-06 · Revealing a face-down Contract you can't complete yet: it goes back face up, your Evidence returns, you gain 1 Booster, and your action board clears (every action token comes off, so the lock from last turn is gone too). You still take exactly 2 actions a turn: after a 1st-action Barter you may take any 1 more action, Barter included. Bartering on an already face-up Contract gives none of this. The written rulebook is out of date here (you said: "'clear' means that if there are any action tokens on your action board, they are removed. you still must make exactly 2 actions on a turn... you only gain the benefits stated if you REVEAL a contract you can't complete.")
- 2026-12-06 · Core loop confirmed by playing sketch C01 (you said: "feels great. the UI is off pretty bad, but we'll get there. core loop confirmed.")
- 2026-12-06 · Hypergate left and right are as seen from your Planet facing the sun: the solid yellow arc marks the left gate, the dotted pink arc the right one. From Glaz, left is the gate toward Hoku; from Atmo, left is the gate toward Bara (you said: "Yellow solid = left (leave glaz, go to lera. spaceforce leave atmo, go to Erux), and dotted pink - go right")
- 2026-12-06 · A Trap you place on a Planet always goes face down; you never get the face-up choice for it (your v2 note 1)
## Ideas for Later
- 2026-12-06 · Rework the turn UI/UX once the core loop is in: e.g. Confirm sits far from the action you just took (your v2 note 2: "we'll have to refine the UI experience later")

## Changes
- 2026-11-14 · Ideate · rules-open: 2 on Open Questions
- 2026-11-14 · Ideate · sketches: 2 on Sketches
- 2026-11-14 · Define · decides: chapters 1, 2, 3, 4 (chosen)
- 2026-11-14 · Define · platform-rules: chapters 5 (chosen)
- 2026-11-15 · Define · scope: 1 on Decisions
- 2026-11-15 · Define · scope: 1 on Cut
- 2026-11-15 · Define · slice: chapters 6, 7; 2 on Sketches; 3 on Open Questions (chosen)
- 2026-11-15 · Define · lock: 1 on Decisions
- 2026-11-15 · Design · sketch-play: 1 on Decisions
- 2026-12-05 · Design · sketch-play: 1 on Decisions
