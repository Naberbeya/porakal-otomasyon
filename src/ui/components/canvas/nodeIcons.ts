import {
  faHandPointer, faClock, faBolt, faPenToSquare, faCodeBranch, faRoute, faCodeMerge, faRepeat, faPause, faFilter,
  faArrowDownAZ, faScissors, faClone, faObjectGroup, faObjectUngroup, faCalculator, faCodeCompare, faCalendar,
  faLock, faCode, faFileLines, faFileExport, faFileImport, faFileCode, faHashtag, faRss, faTerminal, faFolderOpen, faComments, faRobot, faLink, faBrain, faDatabase, faPaperPlane, faEnvelope, faTable, faHardDrive, faWandMagicSparkles, faCommentDots, faGlobe, faReply, faSitemap, faArrowRight, faTriangleExclamation, faNoteSticky, faCube, faGraduationCap, faReceipt, faCalendarCheck,
} from '@fortawesome/free-solid-svg-icons';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';

const map: Record<string, IconDefinition> = {
  'hand-pointer': faHandPointer, clock: faClock, bolt: faBolt, 'pen-to-square': faPenToSquare, 'code-branch': faCodeBranch,
  route: faRoute, 'code-merge': faCodeMerge, repeat: faRepeat, pause: faPause, filter: faFilter, 'arrow-down-a-z': faArrowDownAZ,
  scissors: faScissors, clone: faClone, 'object-group': faObjectGroup, 'object-ungroup': faObjectUngroup, calculator: faCalculator,
  'code-compare': faCodeCompare, calendar: faCalendar, lock: faLock, code: faCode, globe: faGlobe, reply: faReply, sitemap: faSitemap,
  'arrow-right': faArrowRight, 'file-lines': faFileLines, table: faTable, 'hard-drive': faHardDrive, 'file-export': faFileExport, 'file-import': faFileImport, 'file-code': faFileCode, hashtag: faHashtag, rss: faRss, terminal: faTerminal, 'folder-open': faFolderOpen, comments: faComments, robot: faRobot, link: faLink, brain: faBrain, database: faDatabase, 'paper-plane': faPaperPlane, envelope: faEnvelope, 'wand-magic-sparkles': faWandMagicSparkles, 'comment-dots': faCommentDots, 'triangle-exclamation': faTriangleExclamation, 'note-sticky': faNoteSticky, 'graduation-cap': faGraduationCap, receipt: faReceipt, 'calendar-check': faCalendarCheck,
};
export const iconFor = (key: string): IconDefinition => map[key] ?? faCube;
