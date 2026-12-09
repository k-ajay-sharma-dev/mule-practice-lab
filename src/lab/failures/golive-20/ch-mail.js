// Chapters 6 to 8 of go-live part 20: the mail of order-mail-sys-api. The confirmation that cannot start TLS, the returns that
// stay unread because the folder Processed is gone, and the photos that the server refuses because of their size.
import { ask, sawLogs } from '../../platform-kit.js'
import { BIG_MAIL, BOX, CUSTOMER, MAIL_APP } from './base.js'
import { bigArrived, confirmationsSent, folderBack, limitRaised, returnsMoved, seen, tlsFixed } from './checks.js'

export const smtp = [
  { ...sawLogs(MAIL_APP), how: `Runtime Manager, Applications, ${MAIL_APP}, Logs. Each confirmation fails with EMAIL:SEND. Read the message of the error block, and note the port the app uses.` },
  {
    title: 'Read the SMTP dialogue',
    how: 'Mail server from the console menu, tab Server log. Find the lines of order-mail-sys-api: what the server offers after EHLO, what the app sends next, and the answer.',
    done: (s) => seen(s, 'mail-log'),
  },
  ask(
    'What 530 5.7.0 says',
    'The server offers 250-STARTTLS after EHLO. The app sends MAIL FROM at once, and the server answers 530 5.7.0 Must issue a STARTTLS command first. What is the cause?',
    [
      'The password of the mailbox is wrong, which gives 535',
      'Port 587 of this server requires TLS before any mail. The app does not start TLS, because the connection setting for STARTTLS is off: it sent its command in plain text',
      'The mailbox of the customer is full, which gives 552',
      'The message is larger than the limit of the server',
    ],
    1,
    'The numbers in the answers tell the story. 535 is a login that failed, and 552 is a size or a quota. 530 5.7.0 says that the server wants the encrypted channel first, and the line before it shows that the app did not ask for one.',
  ),
  { title: `Read the history of ${MAIL_APP}`, how: `Runtime Manager, Applications, ${MAIL_APP}, Settings, the history of its configurations. The entry of Monday 16:30 differs in one property that has to do with TLS.`, done: (s) => seen(s, `history:${MAIL_APP}`) },
  {
    title: 'Turn STARTTLS on again',
    how: `Runtime Manager, ${MAIL_APP}, Settings, Properties. Port 587 keeps the protocol smtp: set the property for STARTTLS to true. Apply Changes. (Port 465 with smtps would work too, but the port stays as it is.)`,
    done: tlsFixed,
  },
  {
    title: 'See the confirmations arrive',
    how: `Move the clock 4 minutes. The errors of ${MAIL_APP} stop. Mail server, the mailbox ${CUSTOMER}: the confirmation of the order O-7750 is there, with the time of the run.`,
    done: confirmationsSent,
  },
  ask(
    'Why nobody saw it for a day',
    'The confirmations failed from Monday 16:30, yet the shop showed "order placed" and nobody was alerted until customers wrote. Which measures close that gap?',
    [
      'Send the confirmation twice, so one of them arrives',
      'Hide the error from the shop, because the customer has the order anyway',
      'Switch to port 25 for apps, which needs no TLS',
      'Count a failed confirmation as an error of the whole order path, alert on the errors of the mail app, and send a test mail through the real path after every release of the properties',
    ],
    3,
    'A confirmation that fails after the order was placed is hard to notice, because the customer path does not break. An alert on errors of the app and a smoke test after each release of properties would have caught the setting on Monday afternoon. Port 25 is for mail between servers and offers no login to apps.',
  ),
]

export const imap = [
  {
    title: 'Open the mailbox of the order desk',
    how: `Mail server from the console menu, tab Mail, the account ${BOX}. Read the INBOX: the return mails are unread. Then look at the list of folders: which of the folders that the app needs is missing?`,
    done: (s) => seen(s, `mail:${BOX}`),
  },
  {
    title: 'Read the IMAP lines of the server log',
    how: 'Mail server, tab Server log. Find the lines of order-mail-sys-api that end in an answer starting with NO, and the line of 06:40 of the administrator of the server.',
    done: (s) => seen(s, 'mail-log'),
  },
  ask(
    'Why the returns stay unread',
    `${MAIL_APP} reads the unread mail of ${BOX} each minute and moves a handled mail to Processed. The server answers a7 NO [TRYCREATE] Mailbox doesn't exist: Processed. The returns stay unread and the same mails come back at every poll. Why?`,
    [
      'The app marks a mail as read only when it moves it. The move fails, because the folder is gone, so the mail stays unread. The read itself sets no flag, so the next poll finds the mail again',
      'The mail server marks nothing as read for apps',
      'The app reads with POP3, which keeps no flags',
      'The mailbox is full',
    ],
    0,
    'The app reads with a peek, which sets no flag, and the move to Processed is what takes a mail out of the unread list. The line of 06:40 shows an administrator deleted the folder. POP3 would show a different protocol in the log, and a full mailbox gives 552 on delivery, not NO on a move.',
  ),
  {
    title: 'Create the folder again',
    how: `Mail server, tab Mail, the account ${BOX}: create a folder named Processed (the field New folder next to the list of folders). The name must match the name in the log exactly.`,
    done: folderBack,
  },
  {
    title: 'See the returns move',
    how: `Move the clock 3 minutes. The log of ${MAIL_APP} moves the return mails to Processed, and each one is booked once. The INBOX of ${BOX} has no unread returns older than a few minutes, and Processed holds them.`,
    done: returnsMoved,
  },
  ask(
    'Read 40 times, booked once',
    'The same return mails were read at every poll for 50 minutes, yet each return was booked only once. Why, and why is that not enough?',
    [
      'The server removes duplicates, so nothing is wrong',
      'The app remembers the Message-ID of each mail it has handled, so a repeat is skipped. That protects the booking, but not the customer: the unread mail waited, the app logged an error each minute, and nobody was told. An alert on EMAIL:ACCESSING_FOLDER would have shown it in the first minute',
      'The second read of a mail is blocked by the SAS',
      'The folder Error holds a copy, so the return exists twice',
    ],
    1,
    'A dedupe by Message-ID is the right guard against double booking, and it also hides a loop like this one. The log of the app shows the same unread mails and the same error every minute, which an alert on errors turns into a message to a person.',
  ),
]

export const attach = [
  {
    title: 'Read the refused mail in the server log',
    how: `Mail server, tab Server log. Find the NOQUEUE line that rejects the mail of Jon Berg to ${BOX} with 552, with its size and the limit it was compared with. Customer service said the photos bounced.`,
    done: (s) => seen(s, 'mail-log') && seen(s, `mail:${BOX}`),
  },
  ask(
    'Why 19.5 MB is too large',
    `The attachment ${BIG_MAIL} has 19.5 MB. The limit for mail from other servers is 25 MB. The server rejects the mail with 552 5.3.4 Message size exceeds fixed limit, and the size in the log is above 26 million bytes. Why?`,
    [
      'The limit counts in bits, not in bytes',
      'The server counts the message as it travels: a binary attachment is encoded in base64, which makes 3 bytes into 4 characters plus line breaks. 19.5 MB becomes about 26.7 MB, which is above 25 MB',
      'The mailbox quota is too small',
      'The sender has a limit of 10 MB, which the server repeats',
    ],
    1,
    'Mail is a text protocol, so a file is encoded before it is sent, and the limit compares the encoded size. The quota of the mailbox would give a different 552 line (mailbox full), and the line in the log names the size and the limit that was compared.',
  ),
  {
    title: 'Raise the limit for incoming mail',
    how: 'Mail server, tab Settings: the limit for mail from other servers on port 25. Set a limit that lets a message of about 27 MB in, with room for a second one, and Save. Keep the limit for mail that apps send as it is.',
    done: limitRaised,
  },
  {
    title: 'Wait for the next mail with photos',
    how: `Move the clock 25 minutes. The next mail with ${BIG_MAIL} arrives. Mail server, the account ${BOX}: the mail is in a folder, and the log of the app handled it as a return.`,
    done: bigArrived,
  },
  ask(
    'Is a larger limit the answer',
    'Customers send photos of damaged goods, and 25 MB blocked some. What is a sound way to handle it for the long run?',
    [
      'Remove the limit, so no mail is ever refused',
      'Raise the limit by the amount that real mails need, keep the quota of the mailbox in step, and give customers a link to upload photos to a store instead of mail attachments for the big ones. Alert on 552 rejections of this mailbox',
      'Ask customers to send one photo per mail, never more',
      'Put the photos into the body of the mail as text',
    ],
    1,
    'A limit protects the server and the mailboxes, so removing it moves the problem. A link to a store removes the encoding overhead and the quota use, and an alert on rejections shows the next bounce early. Photos in the body are encoded the same way.',
  ),
]
