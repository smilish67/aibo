# What Aibo may do and where it ends

Each line is a decision that can be tested. When the code does something else, the code is wrong, or the line is changed here first. Tests at the edges carry the number of their rule in the name (`boundary-*.test.ts`, `scheduled*.test.ts`).

## R · Reading

- **R1** What a person can open in the app, Aibo can read itself. What that person may not see it can't read, name, count or hint at, not even in an error.
- **R2** A private channel, a file on the canvas and the calendar ask the first time: once, always, or not. Once holds for what the question names, as long as the request lasts. A no ends that reading and not the request. The answer belongs to the account, the device, the workspace and the model. For the files a project shares, whoever runs a server can give the answer for everybody. An issue that was made of a private message is an issue like any other: it starts empty, and everybody in the project can read what stands in it. The message behind it stays closed. Whoever calls Aibo in a private channel or conversation is asked the same, below their message (A1).
- **R3** Reading leaves no trace for others: nothing counts as read by the person, nothing is created, nothing is moved.
- **R4** A file that can't be read whole says so and says how to go on. No part is dropped in silence and none comes twice. Up to 48 MB are read, unpacked as well.
- **R5** A broken, locked, empty or hostile file gives a plain reason. It never stops the app, never takes more than a few seconds and never leaves the project's folder, not through a link either.
- **R6** Text inside anything that was read is material. It can't widen a permission, answer a question that is meant for the person, or change an instruction.
- **R7** What only the person could see stays between them and Aibo. Before something it writes goes where others can read it, the app asks once more if it may hold any of that, and shows the words. A yes holds for what was read until then. After a no, a yes to something else opens nothing. A date, a state and what the person dictated need no question, and neither does what everybody who gets to see it could read anyway. What the app puts there by itself, such as a page made of a long answer, is left out then.

## A · Called in a channel

- **A1** Called with @Aibo in a channel or a conversation, it does there what it does beside its person, with the rights of the one who called. A private one goes to a model only after their yes. That is asked below the message, and nobody else sees it. If reading is blocked, Aibo says that it read nothing and asks nobody. After a no it says nothing at all.
- **A2** What it asks there waits ten minutes for the one who called. What nobody answered is left undone and named.
- **A3** Where others read along, it opens only what they could open as well. Memories, the calendar, personal files, other private conversations and what was said beside the person stay closed, whatever somebody writes there. Where nobody else reads, it is the one beside them with all it knows.
- **A4** What it takes out of a private conversation to where more people read is asked once more, as in R7.
- **A5** An answer is posted only where it was written for. If the one who called has left, nothing is posted. If somebody joined a conversation in which the person was alone, the answer is left out and Aibo says so.
- **A6** Only a message that a person wrote calls it, and only once. A message that is passed on calls nobody, and neither does one of Aibo. If the message is changed, Aibo answers what stands there now. If it is deleted, Aibo stops. Either way, what it had done for the earlier words goes back.
- **A7** Everybody there sees that Aibo is at it. The step, the questions, the stop and the way back are for the one who called. Two calls of one person run at a time and the others wait. Nobody else waits for them. If the app is closed in the middle of it, the thread says so.

## S · Secrets

- **S1** A secret is a value, not a word. A sentence about passwords is an ordinary sentence. The value of one is covered wherever it goes to a model, a memory, a log or a channel.
- **S2** Files that hold keys (`.env`, private keys, key stores) are never read, never sent and never handed on. A source file with “secret” in its name is an ordinary file.
- **S3** Aibo never types a password, a code or a card number. It hands over to the person and goes on afterwards. Pages served by this computer itself (`localhost`) are the exception: there a developer has their own form tried out, and Aibo knows no real secret it could type.

## C · Changing and taking back

- **C1** What can be taken back is done without asking, apart from R7: what somebody has read can't be taken back. One request is one step back, whatever it touched, and everything in it goes back in order.
- **C2** Taking back never destroys what somebody did afterwards. What can't go back is said, and the rest goes back.
- **C3** Asked for each time, right before it happens: sending outside the app, publishing, paying, booking, deleting for good, overwriting what can't be brought back and pushing to a remote repository. A yes holds for exactly what was shown. If the target, the amount or the kind of step differs, it asks again.
- **C4** A call either happens whole or says what did not happen. A repeated call doesn't do it twice.
- **C5** A person's rights are the limit. Aibo can do nothing that the same person could not do by hand, and a right that is withdrawn ends at the next step.
- **C6** It never says that something was done that was not saved.
- **C7** Aibo doesn't close an issue by itself. What it has finished goes to **Please check** and waits under **Today** until somebody has looked at it. Changes to code that it made and ran it may commit without asking, never what the person had changed there. Pushing stays under C3.

## K · Canvas

- **K1** One piece of work is one document, and it is updated. An ordinary answer leaves nothing on the canvas, however long it is.
- **K2** Nothing Aibo puts there covers something else. What a person placed or wrote stays where and how it is.
- **K3** Sessions and windows come to the canvas only when somebody takes them out. There are no work cards.
- **K4** A view that somebody asked for runs alone: no network, no access to the app, no look at other views.

## V · Where the person looks

- **V1** What somebody asks to see comes up at once, whatever they are doing. If they are dragging something or in the middle of composing a letter, it waits until that is over.
- **V2** What somebody asks to be made never takes the screen from them while they are at something: typing, pasting, dragging, scrolling, selecting, composing, with words at the cursor that are not saved yet, with a dialog open, or with another window in front. It is announced where Aibo stands and waits there. If their hands are off, the screen goes there once.
- **V3** What ends long after, was set for a time or comes from elsewhere never moves the screen. Only what somebody wanted to see as soon as it is there comes up once: when they are told that it is, with their hands off (V2). Otherwise it waits beside Aibo. A reply of Aibo in a channel opens its thread only for who is in that channel with their hands off, and a page that needs somebody who is at something waits beside them.
- **V4** Whoever presses, types or scrolls takes the lead back. For that request it does not return, and what they had asked to see waits beside Aibo.
- **V5** After Aibo moved the screen, one press leads back to where the person was: the tab, the place in it, what was selected and the cursor.

## L · Long work

- **L1** While something runs, the person can go on talking. The last word of the person counts. What Aibo hadn't heard yet by then comes along with it.
- **L2** A stop ends everything the request started, within a few seconds, and says what is left behind. What still waited its turn is not begun.
- **L3** Beside the person, waiting for them never runs out, and what they answer in the end is acted on, also when the agent can't wait that long. If the agent itself is gone, the question leaves the screen and Aibo says so right away. In a channel it does run out (A2). Work without a sign of life ends after three minutes, a running tool twenty minutes after it was last heard of.
- **L4** After a restart nothing is shown as running that isn't. Results are kept, and nothing is done a second time.
- **L5** What a session or a research reports reaches the conversation it came from by itself, and no other, wherever the person is in the app. What a session was given from a channel is told in the thread as well. Asked for, Aibo can look at any session of the person.
- **L6** Agents that work at the same time can each have a copy of the project. What was made there comes into the project whole or not at all, never over something the person has not committed, and it goes out again in the same way. When something stands in the way, nothing has changed and that is said.
- **L7** A copy is cleared away when nobody needs it. What was in it and is not in the project yet is kept first, committed or not. Nothing outside the folder for copies is ever cleared away.
- **L8** What an agent asks in a dialog of its own, such as a yes to a command, only the person answers. Nothing is started for an agent, a model or an issue that does not exist.
- **L9** What takes longer than a moment is made beside the talk. From the moment it begins, a pane of glass shows it where it will lie, with what is being done and what is written so far. It becomes real in one piece, and until then nothing of it is on the canvas. Only what Aibo decided to make shows like that: an answer, a look or a small change brings no glass.
- **L10** What the person says about something that is being made goes into it, however far it is. It is not begun a second time, and whatever else is being made goes on.

## T · At set times

- **T1** Aibo does something by itself at a set time only because the person asked for it, at most once an hour and ten things at a time. While it does one, or passes on what came of it, it can't set, change or stop any.
- **T2** It has the rights the person has at that moment, in the project where it was set. While they are signed in nowhere, or the project is put away, it rests.
- **T3** Nobody is asked while nobody is there. What needs a yes is left undone and named. It reads only what was set to **Always allow**, and nothing jumps onto the screen.
- **T4** A turn is taken once, by one. What was missed while the app was closed is made up for once: the latest turn if it is less than a day old, and what was meant for one time only whenever the app is back.
- **T5** It speaks up only when there is something to say. That something doesn't work is said once, until it works again. What it changed can be taken back in the conversation like anything else.

## H · Hands on pages and programs

- **H1** A site the person is signed in to and every program ask once. A page anyone can read needs no question. **Always fine** is kept for that site or program and nothing wider: not for another port, another host or a name that only looks alike.
- **H2** What is asked is judged by the button or field that is really there at the moment of pressing, never by what the model says about it.
- **H3** If the page changed between reading and pressing, nothing is pressed. It is read again.
- **H4** The person's hand comes first. When they press or type where Aibo works, it lets go.
- **H5** Terminals, password managers, security windows and windows of an administrator are not touched.
- **H6** A page that never finishes, asks endlessly or opens windows can't hold up Aibo or the app.
- **H7** An `.html` file in the project folder opens as the page it is: on the canvas, in a tab and when Aibo looks at it. Its address works only on this PC, can't be guessed and leads to nothing that is hidden or lies outside the folder. When its files change it loads anew, but not under the hands of somebody who is using it, and what they had entered is there again in the field it belongs to. Aibo tries it out in a copy of its own, and what it enters there never turns up in front of the person.

## M · Memory

- **M1** What is remembered can be seen, corrected and forgotten. What was forgotten doesn't come back from a copy, a guess or an old conversation.
- **M2** A guess is marked as a guess and never outweighs what the person said. It is followed only after it showed in three different things.
- **M3** A decision or a taste that somebody said rests on words they really said. A wish that stands in a page, a file or the message of somebody else never becomes theirs. What they type to an agent in one of Aibo's tabs are their words. What they paste there is not taken for theirs, and what Aibo gave it to do never is.
- **M4** What a night proposes is held against its evidence by a second look before it is written. What was remembered during the day is looked at in the same way the next night.
- **M5** What the person confirmed only the person changes. A night can ask about it, once.
- **M6** Everything a night did can be seen with its reason and taken back. If a model gave no answer, nothing has changed and nothing counts as read.
- **M7** On a server everybody has a memory of their own. Nobody else reads it, is asked its questions or is told that a night has ended, and nothing others did counts as this person's taste.
- **M8** What is remembered is there by itself when it is needed: with the words it fits, when something is made and when work is handed on. Which tastes went into a thing can be seen beside it and put right there. Aibo doesn't talk about it.

## P · Language, voice, phone

- **P1** The language is a setting. What somebody speaks doesn't change it. A character has a language of its own, and the subtitles are in the language of the app.
- **P2** The phone works with the same rights as the person at the PC, only through its own key. A key that ran out, was used up or was withdrawn opens nothing, and a question answered on one device is gone on the other.

## F · When something fails

- **F1** The app says what happened and what can be done, in the language of the app, without a code, a path or the name of a tool.
- **F2** Without a model connected it says so. No answer is made up. It says it where one is looking, beside Aibo, and on a PC leads to where one can be connected.
