// Chapters 1 and 2 of go-live part 20: the stock file of Brightline over SFTP (a half file, then a right that was taken
// away, so the same file is loaded again and again) and the sales zips of the POS over FTP (closed passive ports, then
// the ASCII mode). Both apps are System APIs that own the connection; the evidence is in their logs and in the server.
import { ask, sawLogs } from '../../platform-kit.js'
import { ARCHIVE, CHANGE, FTP_HOST, IN_DIR, POS_APP, POS_VENDOR, POS_ZIPS, SFTP_APP, SFTP_HOST, SFTP_USER, STOCK_NAME, SUPPLIER_KEY, SUPPLIER_USER } from './base.js'
import { archiveWritable, binaryMode, passiveOpen, resent, seen, sizeFixed, stockOnce, zipsLoaded, zipsRejected, zipsSent } from './checks.js'

export const sftp = [
  { ...sawLogs(SFTP_APP), how: `Runtime Manager, Applications, ${SFTP_APP}, Logs. Find the poll of 05:21: how many stock lines the app loaded from ${STOCK_NAME}, and where it moved the file. Compare with the 8 products in the mail of Brightline Supply.` },
  {
    title: 'Look at the file on the SFTP server',
    how: `SFTP and FTP from the console menu. Pick ${SFTP_HOST} and open the Server tab. In the server log find the lines of 05:20 to 05:25 for ${STOCK_NAME}: the upload, the read of the app and the end of the upload. Then open ${ARCHIVE} and note the size of the file.`,
    done: (s) => seen(s, `sftp:${SFTP_HOST}`),
  },
  ask(
    'Why only 3 of 8 products',
    `The log of ${SFTP_APP} says it loaded 3 stock lines and moved the file to the archive without a warning. In the archive the file has 147 bytes, and the read of the app was logged with 71 bytes and the words upload not finished. What happened?`,
    [
      'The file has a bad header, so the app skipped the other rows',
      'Brightline sent only three products and added the rest later',
      `The app listed ${IN_DIR} while the upload was still running, read the part that was there, loaded it and moved the file away. The rest of the rows came after the move`,
      'The data warehouse refuses rows with the same warehouse code',
    ],
    2,
    'An SFTP server lists a file from the moment its upload starts. The read of 71 bytes was logged as not finished, and the archive file of 147 bytes is the whole file: the upload ended at 05:25, four minutes after the app had read and moved it. A bad header or a bad row would give a WARN with the rejected line and a move to the error folder, and the size of the archive file shows that all 8 products were sent.',
  ),
  { title: `Read the history of ${SFTP_APP}`, how: `Runtime Manager, Applications, ${SFTP_APP}, Settings, the history of its configurations. Compare the property sftp.timeBetweenSizeCheck of the entry before Monday 16:30 with the entry of 16:30.`, done: (s) => seen(s, `history:${SFTP_APP}`) },
  {
    title: 'Make the listener wait for a finished file',
    how: `Runtime Manager, ${SFTP_APP}, Settings, Properties. Put the property sftp.timeBetweenSizeCheck back to a pause of at least one second, so the listener reads the size twice and skips a file that still grows. Apply Changes. The emergency change ${CHANGE} covers this app.`,
    done: sizeFixed,
  },
  {
    title: 'Ask Brightline to send the file again',
    how: `SFTP and FTP: Quickconnect to ${SFTP_HOST} as ${SUPPLIER_USER} with the key file ${SUPPLIER_KEY}, the login of the supplier. Select ${STOCK_NAME} on the local side and Upload it to ${IN_DIR}. The whole file is there at once, so the app can load it whole.`,
    done: resent,
  },
  {
    title: 'Watch the app load the whole file',
    how: `Move the clock 3 minutes. Monitoring, Built-in dashboards, ${SFTP_APP}: the errors rise every minute. Then read the log of the app again: the file is loaded with 8 stock lines, and then something fails.`,
    done: (s) => seen(s, `dash:${SFTP_APP}`) && resent(s),
  },
  ask(
    'Why the same file is loaded every minute',
    `Each minute the log shows "Loaded 8 stock lines of Brightline Supply from ${STOCK_NAME}" and then an error SFTP:ACCESS_DENIED on the move to the archive. The file stays in ${IN_DIR}. What is the cause?`,
    [
      'Brightline uploads the file again every minute',
      `The size check is still 0, so the app does not know the file is finished`,
      'The watermark of the listener was lost in the restart',
      `The user ${SFTP_USER} may no longer write into ${ARCHIVE}: the hosting company of Brightline changed its folders at 06:00. The load works, the move is refused, so the file stays and the next poll loads it again`,
    ],
    3,
    `The server log has one upload by ${SUPPLIER_USER} and a line of 06:00 where brightline-hosting set the write folders of ${SFTP_USER} to ${IN_DIR} and the error folder only. The property of the app was fixed, and the loaded line is followed by the error of the move, so the load works and only the move is refused. Each poll then finds the file again, and every load books the stock lines once more.`,
  ),
  {
    title: 'Give the user back the right to write the archive',
    how: `SFTP and FTP, ${SFTP_HOST}, Server tab, Users: open ${SFTP_USER}. Read its write folders and the line of the server log that changed them. Add the archive folder to the folders it may write, keep the others, Save. Do not remove the limit on folders.`,
    done: archiveWritable,
  },
  {
    title: 'See the file loaded once',
    how: `Move the clock 3 minutes. The log of ${SFTP_APP} loads ${STOCK_NAME} once with 8 stock lines and moves it to ${ARCHIVE}. ${IN_DIR} is empty again and the errors stop.`,
    done: stockOnce,
  },
  ask(
    'Stopping the half file and the double load',
    'Two causes met in one file: a listener that read a file before it was finished, and a move that failed so the file was loaded again. Which set of measures covers both?',
    [
      'Poll every 10 minutes instead of every minute, so the supplier is finished by then',
      'Wait for a finished file with the size check, or better let the supplier upload under a temporary name and rename it at the end. Alert on SFTP errors of the app, and make the load safe to run twice, for example by remembering the file name',
      'Delete each file at once after reading it, so it cannot be loaded twice',
      'Give the user write rights everywhere, so no move can be refused',
    ],
    1,
    'A slower poll only moves the window, it does not close it. A rename at the end of the upload is atomic, so the listener never sees a half file, and a load that remembers the name of the file is harmless when a move fails. The alert tells you the first minute that something is refused, and rights everywhere or a delete before the load are bigger risks than the ones they fix.',
  ),
]

export const ftp = [
  sawLogs(POS_APP),
  {
    title: 'Look at the FTP server',
    how: `SFTP and FTP from the console menu. Pick ${FTP_HOST} and open the Server tab. Read the passive port settings, the server log of 06:10 and the lines of ${POS_APP}. Then open /export/outbox and note the two zips and their sizes.`,
    done: (s) => seen(s, `sftp:${FTP_HOST}`),
  },
  ask(
    'What the timeout on LIST says',
    `The log of ${POS_APP} says: Exception was found trying to list path '/export/outbox': java.net.SocketTimeoutException: Connect timed out (data connection to 10.20.6.21:50035 from the 227 answer of PASV). The login passed. What does this tell you?`,
    [
      'The password of mule_pos_export is wrong',
      'The app uses active mode, which cannot work from the cloud',
      'The control connection works and the server named a passive port for the data, but the data connection never arrived: the firewall in front of the server blocks the passive port range, since the change of 06:10 by the network team',
      'The outbox is empty',
    ],
    2,
    'A wrong password would fail at the login, and the log line shows passive true. The server answered PASV with port 50035 and the client could not connect to it, which is what a closed passive range looks like. The server log has the line where the network team closed the range at 06:10.',
  ),
  {
    title: 'Open the passive ports again',
    how: `SFTP and FTP, ${FTP_HOST}, Server tab, passive ports: the range is closed on the firewall. Tick that the range is open and Save. The range itself stays as it is.`,
    done: passiveOpen,
  },
  {
    title: 'See the next run of the app',
    how: `Move the clock 5 minutes. The log of ${POS_APP} now lists the folder and reads the zips, and each one fails to open with COMPRESSION:INVALID_ARCHIVE and an invalid entry CRC. Compare the size in the log line with the size in /export/outbox and in /export/error.`,
    done: zipsRejected,
  },
  ask(
    'Why the zips are damaged',
    `The zips are 38400 and 41984 bytes on the server. The log says the app read 38250 and 41820 bytes and that the entry CRC is wrong. The log also says transferMode ASCII. What happened?`,
    [
      'The POS vendor sent damaged zips',
      'ASCII mode changes the line ends of a file between systems. Inside a zip those bytes are data, so every changed byte breaks the archive and the size no longer matches. The originals on the server are fine',
      'The zips are too large for FTP',
      'The passive port range is still too small',
    ],
    1,
    'The file on the server is unchanged (it is moved to the error folder with its original size), and a read in BINARY mode gets it whole. In ASCII mode the transfer converts CR LF to LF, which removes a byte here and there, so the read is shorter and the CRC check fails. The property ftp.transferMode was set to ASCII by the release of Monday, which the history of the app shows.',
  ),
  {
    title: 'Put the transfer mode back to BINARY',
    how: `Runtime Manager, ${POS_APP}, Settings, Properties: set ftp.transferMode to BINARY, or remove the property to get the default. Apply Changes.`,
    done: binaryMode,
  },
  {
    title: 'Ask the POS vendor to send the zips again',
    how: `SFTP and FTP: connect to ${FTP_HOST} as ${POS_VENDOR} with FTP, port 21, the password lab-pos-till and the transfer type Binary. Upload ${POS_ZIPS.map((z) => z[0]).join(' and ')} from the local side to /export/outbox.`,
    done: zipsSent,
  },
  {
    title: 'See the zips extracted',
    how: `Move the clock 5 minutes. The log of ${POS_APP} extracts the receipts of both zips and moves them to /export/done. Check the folder in the SFTP and FTP screen.`,
    done: zipsLoaded,
  },
  ask(
    'What belongs in the template',
    'Two settings of the file connection were wrong, one in the firewall and one in the app. Which measures would have shown each of them in minutes, not in the morning?',
    [
      'Check the files every hour by hand',
      'Move the file transfer to FTP with active mode, which needs no passive ports',
      'Keep transferMode BINARY in the shared template and test a zip in the pipeline. Ask the network team to announce a change of the firewall, and keep the alert on errors of the app: FTP:CONNECTIVITY with a timeout is the sign of a closed range',
      'Turn the transfer mode to AUTO, so the connector picks the right one',
    ],
    2,
    'A zip in the test run shows a wrong mode before it reaches Production, and the alert on errors shows a closed range at the first poll. Active mode cannot work from a cloud app, and AUTO converts the files with a text extension, which is a different risk and not a guard.',
  ),
]
