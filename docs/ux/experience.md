# What a good experience in Aibo is

You talk with Kurisu about the same material, see on the spot how far the work you gave away has come, and go on another time. When you change the character or the model, the documents and tools you made together and the decisions you confirmed stay.

This is a draft for deciding about the product. It is for the choices that are left after the prohibitions of [the UX rules](../UX-RULES.md) and [the handover](../AIBO-HANDOVER-SPEC.md) have been applied. The examples below never go into the app as fixed texts or sample data. What is really supported stands with the evidence and test results of each feature.

## First ask what the person was doing

| Situation                            | A natural next step                                                                                                                                    | A sign of being lost                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Keep one message as something to do  | Make an issue from that message, and find both from either side again. Ask only when the project would be a guess.                                     | Copying the conversation into a form. Going back loses the answer you were typing. |
| See who changed this date and why    | Look at the detail, comments, history and linked conversation of one issue. When a date moves, table and calendar move too.                            | Searching again in every view. The same thing stands on the screen in two states.  |
| A note in a meeting needs structure  | From the title, Enter goes right into the text. Turn the same document into a canvas, arrange it, and go on writing.                                   | Making a new canvas and copying. Shapes, attachments and links don't come back.    |
| Have Kurisu look at material         | See what goes along, and ask. From where you asked, open the session in charge and its result.                                                         | Having to make sessions, results and names of agents first.                        |
| Check something important on the way | Voice and a short word are at the centre. See what is to be approved and what it does, decide, and go back to where you were.                          | Having to steer a whole remote browser because of a sign-in or an approval.        |
| Ask about the same decision tomorrow | Open the conclusion, its evidence and how far it applies together. If the evidence has changed, show what that means and what is proposed, kept apart. | A guess stays as if it were a fact. Having to file memories yourself.              |

## Place and attention

- **The left is where I go looking.** The common menu keeps its order and meaning in every project. A project is listed once. It isn't doubled under another title, and there is no second entry such as “Ask Aibo” for talking.
- **The centre is what I am doing now.** The first tab is the board of the project. Document and canvas are two ways to look at the same material. A global screen takes the whole centre and shows its title and the way back. Esc belongs to one place at a time: first a small popup, then a selection, a detail, a global screen. While Korean is being composed, Esc and Enter are never taken as commands.
- **The right is my colleague.** The character speaks to me and brings results. It keeps apart where I am, what it really shares and what it can't read. It doesn't show the number of selected things when there are none, or names of internal objects. While it works, what I need to stop it or to come back comes first.
- **I know where a text goes.** Channel, answer in a thread, personal message and word to a colleague are kept apart. If the target isn't on the screen, the keyboard can't send there either. Nothing is copied by itself between the conversation at the right and a channel.

## Density and rhythm

The kind of work decides on the screen. A channel keeps what you read close to where you write. With a single message, you go on right from the description and that message. With many, the place where you were reading and where the new ones begin become important. The unit of a list of issues is a row, and the eye has to be able to follow title, state and assignee. The width of a document keeps long sentences easy to read, and the canvas uses the space that is left. Nothing is added just to fill the screen.

What is used often is found next to the content and on the keyboard. Answers and selections stay visible when the pointer moves away. Rare settings go into the menu of the thing they belong to. A button with only a sign gets a name that says what it does, and can be reached by keyboard. A state is recognised by words or a sign, not by colour alone. Cut-off letters, line breaks, long paths and selecting several things are checked in a narrow window as well.

## Never ask the person who deletes for approval again

The word “delete” alone doesn't decide whether something needs approval. First see who changes what, whether others are affected already, and what can be taken back afterwards. The server checks permissions every time.

| What a person does                                        | What has to happen on the screen                                                                               | What to check                                                                                                                                                                                    |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Deletes one issue                                         | It disappears at once from the list. Its key and Undo appear once.                                             | There is no question and nothing waits for approval. After loading again, the original issue can be restored from the trash of the project. Comments, files and links to channels come back too. |
| Archives an issue                                         | It leaves the active list and can still be found in the archive.                                               | It isn't mixed up with the trash. An archived issue that is deleted and restored is archived again.                                                                                              |
| Restores a deleted label                                  | Brings back the old connections as far as possible, and says so when something clashes.                        | It doesn't overwrite what a colleague sorted differently since. An old undo can't restore the next deletion.                                                                                     |
| Gives up on an attachment that failed                     | Ends sending that file. The text can still be written.                                                         | Neither connecting again nor saving nor a change in another window sends the file that was given up. There is one place to try again.                                                            |
| Gives an agent something outside that can't be taken back | Before it runs, shows the target, how far it goes and what it does. The approval counts only for that request. | Tier 2 in the table of permissions isn't done before approval. After a refusal, a timeout or a changed target, an old approval is never used again.                                              |

Whoever tests it does the same thing twice. Restore the first deletion, delete again and press the old notice, or restore in two windows almost at once. Also after opening the window again, what the person saw and what the server recorded have to be the same.

## When you can trust it with work

1. **Say who does it.** What I write is simply written. Sessions and results of an agent come out of a conversation or a tool. A proposal and an approval, a request and a success never have the same words.
2. **A failure never means writing it again.** Moving away while typing, reconnecting, failing to save and editing at the same time are taken care of. When sending fails, text and attachments stay and the same thing is tried again. What can be taken back is taken back where it was done. For something risky outside, ask exactly once what is to be approved. When a part of the window breaks, only its place says “Something went wrong here.” with **Open again**, and everything around it goes on. If it fails again at once, it says so and offers to load the app again; only the person does that. A part that covers the whole screen has **Close** as well. What is typed to Aibo and not sent is still there after the app was loaded anew.
3. **Find the same thing again.** Don't make copies for every screen. A link checks the permission again when it opens and finds the exact original. Passing on a link gives no access. Someone who can't read it sees neither title nor content nor a preview.
4. **My colleague's attention is my attention too.** The screen moves to what I asked to see, to what was made for me only when my hands are off, and to the spotlight and handover of the specification. One press leads back to where I was. When I come back, what I typed, what was selected and the context are alive. Unrelated activity and the same notice aren't repeated.

## When a change is checked

Don't stop at the name of a feature or the answer of an API. Look at a clean account, at one entry, and at a screen of real size that overflows. Go through these three flows to the end with mouse and keyboard.

- Send a file and a text in a channel, answer, and keep it as an issue. Change the state and follow the source. Look at the answer you were typing and at the due date.
- Write a document and change the same sentence on the canvas. Go to another project and come back. Compare the text in a new window and even the bytes of a downloaded attachment.
- Select material, ask your colleague and look at the session and the result. Close a free tab and bring it back, and see whether a global screen returns you to the project and place where you were.

When you judge how something works, write one line for what you saw, what you did and what was left. Of the troubles, choose the ones that matter: a broken network, a permission taken back, a quick double click, editing at the same time. Keep a narrowed desktop window and a real phone apart. Comparing sources, building, testing in a browser and testing on a device are written down separately. Test data never goes into the code of the product.

An independent check judges each of the five points in [section 6 of the UX rules](../UX-RULES.md#6-오케스트레이터astra-63-머지-전-감사-게이트). Even if the frozen end-to-end test passes, a lost text, something shared without permission, something sent to the wrong place or a missing attachment means that it isn't done.
