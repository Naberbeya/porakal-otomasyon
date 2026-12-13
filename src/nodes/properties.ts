// Düğüm parametre şemaları (n8n INodeProperties alt kümesi). Arayüz formu ve çalıştırıcı varsayılanları bunu kullanır.
// Adlar/varsayılanlar n8n dışa aktarımıyla uyumludur; metinler n8n arayüzünden gözlenenlere göre yazılmıştır.
export type PropType = 'string' | 'number' | 'boolean' | 'options' | 'multiOptions' | 'json' | 'dateTime' | 'collection' | 'fixedCollection' | 'notice' | 'filter' | 'assignmentCollection' | 'hidden';
export interface PropOption { name: string; value: string | number | boolean; description?: string }
export interface FixedGroup { name: string; displayName: string; values: PropDef[] }
export interface PropDef {
  displayName: string; name: string; type: PropType; default?: unknown;
  description?: string; placeholder?: string; required?: boolean; noDataExpression?: boolean;
  options?: PropOption[] | PropDef[] | FixedGroup[];
  typeOptions?: { rows?: number; minValue?: number; maxValue?: number; multipleValues?: boolean; multipleValueButtonText?: string; editor?: 'code' | 'jsEditor' | 'htmlEditor'; password?: boolean };
  displayOptions?: { show?: Record<string, unknown[]>; hide?: Record<string, unknown[]> };
}

const B = 'n8n-nodes-base.';
const o = (...pairs: Array<[string, string | number | boolean, string?]>): PropOption[] => pairs.map(([name, value, description]) => ({ name, value, description }));
const show = (k: string, ...v: unknown[]) => ({ show: { [k]: v } });
const showAll = (r: Record<string, unknown[]>) => ({ show: r });

/** If/Filter/Switch koşul parametresi için ortak varsayılan (n8n v2.2 biçimi). */
export const emptyFilter = () => ({ options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 }, conditions: [{ leftValue: '', rightValue: '', operator: { type: 'string', operation: 'equals' } }], combinator: 'and' });

const filterProp = (name = 'conditions', extra: Partial<PropDef> = {}): PropDef => ({ displayName: 'Conditions', name, type: 'filter', default: emptyFilter(), ...extra });
const matchOptions = (): PropDef => ({
  displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option',
  options: [
    { displayName: 'Ignore Case', name: 'ignoreCase', type: 'boolean', default: true, description: 'Whether to ignore letter case when evaluating conditions' },
    { displayName: 'Less Strict Type Validation', name: 'looseTypeValidation', type: 'boolean', default: true, description: 'Whether to try casting value types based on the selected operator' },
  ],
});

const interval = (field: string, label: string, extra: PropDef[] = []): FixedGroup[] => [{ name: field, displayName: label, values: extra }];
void interval;

export const PROPERTIES: Record<string, PropDef[]> = {
  [B + 'manualTrigger']: [
    { displayName: 'This node is where the workflow execution starts (when you click the ‘test’ button on the canvas).', name: 'notice', type: 'notice', default: '' },
  ],
  [B + 'executeWorkflowTrigger']: [
    { displayName: 'Input data mode', name: 'inputSource', type: 'options', default: 'passthrough', options: o(['Accept all data', 'passthrough', 'Pass through all input data from the calling workflow'], ['Define using fields below', 'workflowInputs'], ['Define using JSON example', 'jsonExample']) },
  ],
  [B + 'scheduleTrigger']: [
    {
      displayName: 'Trigger Rules', name: 'rule', type: 'fixedCollection', default: { interval: [{ field: 'days' }] }, typeOptions: { multipleValues: true, multipleValueButtonText: 'Add Rule' },
      options: [{
        name: 'interval', displayName: 'Trigger Interval', values: [
          { displayName: 'Trigger Interval', name: 'field', type: 'options', default: 'days', options: o(['Seconds', 'seconds'], ['Minutes', 'minutes'], ['Hours', 'hours'], ['Days', 'days'], ['Weeks', 'weeks'], ['Months', 'months'], ['Custom (Cron)', 'cronExpression']) },
          { displayName: 'Seconds Between Triggers', name: 'secondsInterval', type: 'number', default: 30, displayOptions: show('field', 'seconds') },
          { displayName: 'Minutes Between Triggers', name: 'minutesInterval', type: 'number', default: 5, displayOptions: show('field', 'minutes') },
          { displayName: 'Hours Between Triggers', name: 'hoursInterval', type: 'number', default: 1, displayOptions: show('field', 'hours') },
          { displayName: 'Days Between Triggers', name: 'daysInterval', type: 'number', default: 1, displayOptions: show('field', 'days') },
          { displayName: 'Weeks Between Triggers', name: 'weeksInterval', type: 'number', default: 1, displayOptions: show('field', 'weeks') },
          { displayName: 'Months Between Triggers', name: 'monthsInterval', type: 'number', default: 1, displayOptions: show('field', 'months') },
          { displayName: 'Trigger on Weekdays', name: 'triggerAtDay', type: 'multiOptions', default: [0], displayOptions: show('field', 'weeks'), options: o(['Monday', 1], ['Tuesday', 2], ['Wednesday', 3], ['Thursday', 4], ['Friday', 5], ['Saturday', 6], ['Sunday', 0]) },
          { displayName: 'Trigger at Day of Month', name: 'triggerAtDayOfMonth', type: 'number', default: 1, typeOptions: { minValue: 1, maxValue: 31 }, displayOptions: show('field', 'months') },
          { displayName: 'Trigger at Hour', name: 'triggerAtHour', type: 'options', default: 0, displayOptions: show('field', 'days', 'weeks', 'months'), options: Array.from({ length: 24 }, (_, h) => ({ name: h === 0 ? 'Midnight' : h === 12 ? 'Noon' : `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`, value: h })) },
          { displayName: 'Trigger at Minute', name: 'triggerAtMinute', type: 'number', default: 0, typeOptions: { minValue: 0, maxValue: 59 }, displayOptions: show('field', 'hours', 'days', 'weeks', 'months') },
          { displayName: 'Expression', name: 'expression', type: 'string', default: '', placeholder: 'eg. 0 15 * * 1-5', displayOptions: show('field', 'cronExpression') },
        ],
      }],
    },
  ],
  [B + 'webhook']: [
    { displayName: 'HTTP Method', name: 'httpMethod', type: 'options', default: 'GET', noDataExpression: true, options: o(['DELETE', 'DELETE'], ['GET', 'GET'], ['HEAD', 'HEAD'], ['PATCH', 'PATCH'], ['POST', 'POST'], ['PUT', 'PUT']) },
    { displayName: 'Path', name: 'path', type: 'string', default: '', placeholder: 'webhook', required: true, description: 'The path to listen to' },
    { displayName: 'Authentication', name: 'authentication', type: 'options', default: 'none', options: o(['None', 'none'], ['Basic Auth', 'basicAuth'], ['Header Auth', 'headerAuth']) },
    { displayName: 'Respond', name: 'responseMode', type: 'options', default: 'onReceived', options: o(['Immediately', 'onReceived', 'As soon as this node executes'], ['When Last Node Finishes', 'lastNode', 'Returns data of the last-executed node'], ["Using 'Respond to Webhook' Node", 'responseNode', 'Response defined in that node']) },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Response Code', name: 'responseCode', type: 'number', default: 200 },
      { displayName: 'Raw Body', name: 'rawBody', type: 'boolean', default: false },
      { displayName: 'Ignore Bots', name: 'ignoreBots', type: 'boolean', default: false },
    ] },
  ],
  [B + 'errorTrigger']: [
    { displayName: 'This node will trigger when there is an error in another workflow, as long as that workflow is set up to do so. To set this up, contact the workflows that should trigger this one and set this workflow as the ‘Error Workflow’ in the workflow settings.', name: 'notice', type: 'notice', default: '' },
  ],
  [B + 'readWriteFile']: [
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'read', noDataExpression: true, options: o(['Read File(s) From Disk', 'read', 'Retrieve one or more files from the computer that runs n8n'], ['Write File to Disk', 'write', 'Create a binary file on the computer that runs n8n']) },
    { displayName: 'File(s) Selector', name: 'fileSelector', type: 'string', default: '', required: true, placeholder: '/home/user/Pictures/**/*.png', description: 'Specify a file\'s path or path pattern to read multiple files. Always use forward-slashes for path separator even on Windows.', displayOptions: show('operation', 'read') },
    { displayName: 'File Path and Name', name: 'fileName', type: 'string', default: '', required: true, placeholder: '/data/example.jpg', description: 'Path and name of the file that should be written. Also include the file extension.', displayOptions: show('operation', 'write') },
    { displayName: 'Input Binary Field', name: 'dataPropertyName', type: 'string', default: 'data', required: true, description: 'Name of the binary property which contains the data for the file to be written', displayOptions: show('operation', 'write') },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Put Output File in Field', name: 'dataPropertyName', type: 'string', default: 'data', description: 'By default \'data\' is used', displayOptions: show('/operation', 'read') },
      { displayName: 'Append', name: 'append', type: 'boolean', default: false, description: 'Whether to append to an existing file', displayOptions: show('/operation', 'write') },
    ] },
  ],
  [B + 'convertToFile']: [
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'csv', noDataExpression: true, options: o(['Convert to CSV', 'csv', 'Transform input data into a CSV file'], ['Convert to JSON', 'json', 'Transform input data into a JSON file'], ['Convert to Text File', 'text', 'Transform a string into a text file'], ['Move Base64 String to File', 'toBinary', 'Convert a base64-encoded string into a binary file']) },
    { displayName: 'Mode', name: 'mode', type: 'options', default: 'once', displayOptions: show('operation', 'json'), options: o(['All Items to One File', 'once'], ['Each Item to Separate File', 'each']) },
    { displayName: 'Text Input Field', name: 'sourceProperty', type: 'string', default: '', required: true, placeholder: 'e.g. data', description: 'The name of the input field that contains the string to convert', displayOptions: show('operation', 'text', 'toBinary') },
    { displayName: 'Put Output File in Field', name: 'binaryPropertyName', type: 'string', default: 'data', description: 'The name of the output field to put the file in' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'File Name', name: 'fileName', type: 'string', default: '', description: 'Name of the output file' },
      { displayName: 'Delimiter', name: 'delimiter', type: 'string', default: ',', displayOptions: show('/operation', 'csv') },
      { displayName: 'Header Row', name: 'headerRow', type: 'boolean', default: true, displayOptions: show('/operation', 'csv') },
      { displayName: 'Format', name: 'format', type: 'boolean', default: false, description: 'Whether to format the JSON output for easy reading', displayOptions: show('/operation', 'json') },
      { displayName: 'Encoding', name: 'encoding', type: 'options', default: 'utf8', displayOptions: show('/operation', 'text'), options: o(['UTF-8', 'utf8'], ['UTF-16 LE', 'utf16le'], ['Latin-1', 'latin1']) },
      { displayName: 'MIME Type', name: 'mimeType', type: 'string', default: '', placeholder: 'application/octet-stream', displayOptions: show('/operation', 'toBinary') },
    ] },
  ],
  [B + 'extractFromFile']: [
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'csv', noDataExpression: true, options: o(['Extract From CSV', 'csv'], ['Extract From JSON', 'fromJson'], ['Extract From Text File', 'text'], ['Extract From XML', 'xml'], ['Move File to Base64 String', 'binaryToPropery']) },
    { displayName: 'Input Binary Field', name: 'binaryPropertyName', type: 'string', default: 'data', required: true, placeholder: 'e.g. data', description: 'The name of the input field that contains the file' },
    { displayName: 'Destination Output Field', name: 'destinationKey', type: 'string', default: 'data', required: true, description: 'The name of the output field that will contain the extracted data', displayOptions: show('operation', 'fromJson', 'text', 'xml', 'binaryToPropery') },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Delimiter', name: 'delimiter', type: 'string', default: ',', displayOptions: show('/operation', 'csv') },
      { displayName: 'Header Row', name: 'headerRow', type: 'boolean', default: true, displayOptions: show('/operation', 'csv') },
      { displayName: 'Start Line', name: 'fromLine', type: 'number', default: 0, displayOptions: show('/operation', 'csv') },
      { displayName: 'Skip Empty Lines', name: 'skipEmptyLines', type: 'boolean', default: true, displayOptions: show('/operation', 'csv') },
      { displayName: 'Encoding', name: 'encoding', type: 'options', default: 'utf8', options: o(['UTF-8', 'utf8'], ['UTF-16 LE', 'utf16le'], ['Latin-1', 'latin1']) },
      { displayName: 'Keep Source', name: 'keepSource', type: 'boolean', default: false, description: 'Whether to keep the binary data in the output item' },
    ] },
  ],
  [B + 'xml']: [
    { displayName: 'Mode', name: 'mode', type: 'options', default: 'xmlToJson', noDataExpression: true, options: o(['XML to JSON', 'xmlToJson', 'Converts data from XML to JSON'], ['JSON to XML', 'jsonToXml', 'Converts data from JSON to XML']) },
    { displayName: 'Property Name', name: 'dataPropertyName', type: 'string', default: 'data', required: true, description: 'Name of the property which contains the XML (xml to json) or in which to write the XML (json to xml)' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Attribute Key', name: 'attrkey', type: 'string', default: '$', description: 'Prefix that is used to access the attributes' },
      { displayName: 'Character Key', name: 'charkey', type: 'string', default: '_', description: 'Prefix that is used to access the character content' },
      { displayName: 'Explicit Array', name: 'explicitArray', type: 'boolean', default: false, description: 'Whether to always put child nodes in an array' },
      { displayName: 'Explicit Root', name: 'explicitRoot', type: 'boolean', default: true, description: 'Whether to set the root node as the first key of the result' },
      { displayName: 'Merge Attributes', name: 'mergeAttrs', type: 'boolean', default: false },
      { displayName: 'Normalize', name: 'normalize', type: 'boolean', default: false, description: 'Whether to trim whitespace inside text nodes' },
      { displayName: 'Trim', name: 'trim', type: 'boolean', default: false, description: 'Whether to trim whitespace at the beginning and end of text nodes' },
      { displayName: 'Ignore Attributes', name: 'ignoreAttrs', type: 'boolean', default: false },
      { displayName: 'Lower-Case Tags', name: 'normalizeTags', type: 'boolean', default: false },
      { displayName: 'Root Name', name: 'rootName', type: 'string', default: 'root', description: 'Root element name to be used (JSON to XML)' },
      { displayName: 'Headless', name: 'headless', type: 'boolean', default: false, description: 'Whether to omit the XML header (JSON to XML)' },
      { displayName: 'CDATA', name: 'cdata', type: 'boolean', default: false, description: 'Whether to wrap text containing special characters in CDATA (JSON to XML)' },
    ] },
  ],
  [B + 'html']: [
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'extractHtmlContent', noDataExpression: true, options: o(['Extract HTML Content', 'extractHtmlContent']) },
    { displayName: 'Source Data', name: 'sourceData', type: 'options', default: 'json', description: 'If HTML should be read from binary or JSON data', options: o(['JSON', 'json'], ['Binary', 'binary']) },
    { displayName: 'Input Binary Field', name: 'dataPropertyName', type: 'string', default: 'data', required: true, displayOptions: show('sourceData', 'binary'), description: 'Name of the binary property in which the HTML to extract the data from can be found' },
    { displayName: 'JSON Property', name: 'dataPropertyName', type: 'string', default: 'data', required: true, displayOptions: show('sourceData', 'json'), description: 'Name of the JSON property in which the HTML to extract the data from can be found. The property can either contain a string or an array of strings.' },
    { displayName: 'Extraction Values', name: 'extractionValues', type: 'fixedCollection', default: {}, placeholder: 'Add Value', typeOptions: { multipleValues: true }, options: [{ name: 'values', displayName: 'Values', values: [
      { displayName: 'Key', name: 'key', type: 'string', default: '', description: 'The key under which the extracted value should be saved' },
      { displayName: 'CSS Selector', name: 'cssSelector', type: 'string', default: '', placeholder: '.price', description: 'The CSS selector to use' },
      { displayName: 'Return Value', name: 'returnValue', type: 'options', default: 'text', options: o(['Attribute', 'attribute', 'Get an attribute value like "class" from an element'], ['HTML', 'html', 'Get the HTML the element contains'], ['Text', 'text', 'Get only the text content of the element'], ['Value', 'value', 'Get value of an input, select or textarea']) },
      { displayName: 'Attribute', name: 'attribute', type: 'string', default: '', placeholder: 'class', description: 'The name of the attribute to return the value off', displayOptions: show('returnValue', 'attribute') },
      { displayName: 'Skip Selectors', name: 'skipSelectors', type: 'string', default: '', placeholder: 'img, .ad', description: 'Comma-separated list of selectors to skip when extracting' },
      { displayName: 'Return Array', name: 'returnArray', type: 'boolean', default: false, description: 'Whether to return the values as an array so if multiple ones get found they also get returned separately' },
    ] }] },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Trim Values', name: 'trimValues', type: 'boolean', default: true, description: 'Whether to remove automatically all spaces and newlines from the beginning and end of the values' },
      { displayName: 'Clean Up Text', name: 'cleanUpText', type: 'boolean', default: true, description: 'Whether to remove leading and trailing whitespace, line breaks and condense multiple spaces into a single space' },
    ] },
  ],
  [B + 'markdown']: [
    { displayName: 'Mode', name: 'mode', type: 'options', default: 'markdownToHtml', options: o(['Markdown to HTML', 'markdownToHtml', 'Convert data from Markdown to HTML'], ['HTML to Markdown', 'htmlToMarkdown', 'Convert data from HTML to Markdown']) },
    { displayName: 'HTML', name: 'html', type: 'string', default: '', required: true, typeOptions: { rows: 5 }, displayOptions: show('mode', 'htmlToMarkdown'), description: 'The HTML to be converted to markdown' },
    { displayName: 'Markdown', name: 'markdown', type: 'string', default: '', required: true, typeOptions: { rows: 5 }, displayOptions: show('mode', 'markdownToHtml'), description: 'The Markdown to be converted to html' },
    { displayName: 'Destination Key', name: 'destinationKey', type: 'string', default: 'data', required: true, placeholder: '', description: 'The field to put the output in. Specify nested fields using dots, e.g."level1.level2.newKey".' },
  ],
  [B + 'rssFeedRead']: [
    { displayName: 'URL', name: 'url', type: 'string', default: '', required: true, description: 'URL of the RSS feed' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Ignore SSL Issues (Insecure)', name: 'ignoreSSL', type: 'boolean', default: false, description: 'Whether to connect even if SSL certificate validation is not possible' },
    ] },
  ],
  [B + 'executeCommand']: [
    { displayName: 'Execute Once', name: 'executeOnce', type: 'boolean', default: true, description: 'Whether to execute only once instead of once for each entry' },
    { displayName: 'Command', name: 'command', type: 'string', default: '', required: true, placeholder: 'echo "test"', description: 'The command to execute', typeOptions: { rows: 3 } },
  ],
  [B + 'gmailTrigger']: [
    { displayName: 'Poll Times', name: 'pollTimes', type: 'fixedCollection', default: { item: [{ mode: 'everyMinute' }] }, placeholder: 'Add Poll Time', typeOptions: { multipleValues: true }, description: 'Time at which polling should occur', options: [
      { displayName: 'Item', name: 'item', values: [
        { displayName: 'Mode', name: 'mode', type: 'options', default: 'everyDay', options: o(['Every Minute', 'everyMinute'], ['Every Hour', 'everyHour'], ['Every Day', 'everyDay'], ['Every Week', 'everyWeek'], ['Every Month', 'everyMonth'], ['Every X', 'everyX'], ['Custom', 'custom']) },
        { displayName: 'Hour', name: 'hour', type: 'number', default: 14, typeOptions: { minValue: 0, maxValue: 23 }, description: 'The hour of the day to trigger', displayOptions: show('mode', 'everyDay', 'everyWeek', 'everyMonth') },
        { displayName: 'Minute', name: 'minute', type: 'number', default: 0, typeOptions: { minValue: 0, maxValue: 59 }, description: 'The minute of the day to trigger', displayOptions: show('mode', 'everyHour', 'everyDay', 'everyWeek', 'everyMonth') },
        { displayName: 'Day of Month', name: 'dayOfMonth', type: 'number', default: 1, typeOptions: { minValue: 1, maxValue: 31 }, description: 'The day of the month to trigger', displayOptions: show('mode', 'everyMonth') },
        { displayName: 'Weekday', name: 'weekday', type: 'options', default: '1', options: o(['Monday', '1'], ['Tuesday', '2'], ['Wednesday', '3'], ['Thursday', '4'], ['Friday', '5'], ['Saturday', '6'], ['Sunday', '0']), description: 'The weekday to trigger', displayOptions: show('mode', 'everyWeek') },
        { displayName: 'Cron Expression', name: 'cronExpression', type: 'string', default: '* * * * * *', description: 'Use custom cron expression. Values and ranges as follows: Seconds (0-59), Minutes (0-59), Hours (0-23), Day of Month (1-31), Months (0-11), Day of Week (0-6)', displayOptions: show('mode', 'custom') },
        { displayName: 'Value', name: 'value', type: 'number', default: 2, typeOptions: { minValue: 1 }, description: 'All how many X minutes/hours it should trigger', displayOptions: show('mode', 'everyX') },
        { displayName: 'Unit', name: 'unit', type: 'options', default: 'hours', options: o(['Minutes', 'minutes'], ['Hours', 'hours']), displayOptions: show('mode', 'everyX') },
      ] },
    ] },
    { displayName: 'Event', name: 'event', type: 'options', default: 'messageReceived', options: o(['Message Received', 'messageReceived']) },
    { displayName: 'Simplify', name: 'simple', type: 'boolean', default: true, description: 'Whether to return a simplified version of the response instead of the raw data' },
    { displayName: 'Max Emails per Poll', name: 'maxResults', type: 'number', default: 10, typeOptions: { minValue: 1, maxValue: 100 }, description: 'Most emails fetched in one poll; the rest are picked up in the next ones' },
    { displayName: 'Filters', name: 'filters', type: 'collection', default: {}, placeholder: 'Add Filter', options: [
      { displayName: 'Include Spam and Trash', name: 'includeSpamTrash', type: 'boolean', default: false, description: 'Whether to include messages from SPAM and TRASH in the results' },
      { displayName: 'Include Drafts', name: 'includeDrafts', type: 'boolean', default: false, description: 'Whether to include email drafts in the results' },
      { displayName: 'Label Names or IDs', name: 'labelIds', type: 'string', default: '', description: 'Only return messages with these label IDs (comma-separated, e.g. INBOX, Label_123)' },
      { displayName: 'Search', name: 'q', type: 'string', default: '', placeholder: 'has:attachment', description: 'Only return messages matching the specified query. Supports the same query format as the Gmail search box.' },
      { displayName: 'Read Status', name: 'readStatus', type: 'options', default: 'unread', options: o(['Unread and read emails', 'both'], ['Unread emails only', 'unread'], ['Read emails only', 'read']), description: 'Filter emails by whether they have been read or not' },
      { displayName: 'Sender', name: 'sender', type: 'string', default: '', description: 'Sender name or email to filter by' },
    ] },
  ],
  [B + 'telegramTrigger']: [
    { displayName: 'Trigger On', name: 'updates', type: 'multiOptions', default: ['message'], required: true, description: 'The update types to start the workflow on. Updates are polled with getUpdates (every few seconds) because the desktop app has no public webhook address', options: o(['Message', 'message', 'Trigger on new incoming message of any kind — text, photo, sticker, etc.'], ['Edited Message', 'edited_message'], ['Channel Post', 'channel_post'], ['Edited Channel Post', 'edited_channel_post'], ['Callback Query', 'callback_query', 'Trigger on new incoming callback query'], ['Inline Query', 'inline_query'], ['Poll', 'poll'], ['*', '*', 'Trigger on any update']) },
    { displayName: 'Additional Fields', name: 'additionalFields', type: 'collection', default: {}, placeholder: 'Add Field', options: [
      { displayName: 'Restrict to Chat IDs', name: 'chatIds', type: 'string', default: '', description: 'Only trigger for these chat IDs. Multiple IDs can be separated by a comma.' },
      { displayName: 'Restrict to User IDs', name: 'userIds', type: 'string', default: '', description: 'Only trigger for these user IDs. Multiple IDs can be separated by a comma.' },
    ] },
  ],
  [B + 'localFileTrigger']: [
    { displayName: 'Trigger On', name: 'triggerOn', type: 'options', default: 'changesToSpecificFile', options: o(['Changes to a Specific File', 'file'], ['Changes Involving a Specific Folder', 'folder']) },
    { displayName: 'File to Watch', name: 'path', type: 'string', default: '', placeholder: '/data/invoices/1.pdf', displayOptions: show('triggerOn', 'file') },
    { displayName: 'Folder to Watch', name: 'path', type: 'string', default: '', placeholder: '/data/invoices', displayOptions: show('triggerOn', 'folder') },
    { displayName: 'Watch for', name: 'events', type: 'multiOptions', default: [], displayOptions: show('triggerOn', 'folder'), options: o(['File Added', 'add'], ['File Changed', 'change'], ['File Deleted', 'unlink'], ['Folder Added', 'addDir'], ['Folder Deleted', 'unlinkDir']) },
    { displayName: 'Watch for', name: 'events', type: 'multiOptions', default: [], displayOptions: show('triggerOn', 'file'), options: o(['File Changed', 'change'], ['File Deleted', 'unlink']) },
  ],
  [B + 'chatTrigger']: [
    { displayName: 'Make Chat Publicly Available', name: 'public', type: 'boolean', default: false, description: 'Whether to make the chat publicly available or not (not supported in this build: the chat opens inside the editor)' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Title', name: 'title', type: 'string', default: '', description: 'Title shown at the top of the chat' },
    ] },
  ],
  [B + 'agent']: [
    { displayName: 'Source for Prompt (User Message)', name: 'promptType', type: 'options', default: 'auto', options: o(['Connected Chat Trigger Node', 'auto', 'Looks for an input field called \'chatInput\' that is coming from a directly connected Chat Trigger'], ['Define below', 'define', 'Use an expression to reference data in previous nodes or enter static text']) },
    { displayName: 'Prompt (User Message)', name: 'text', type: 'string', default: '', required: true, placeholder: 'e.g. Hello, how can you help me?', typeOptions: { rows: 2 }, displayOptions: show('promptType', 'define') },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'System Message', name: 'systemMessage', type: 'string', default: 'You are a helpful assistant', typeOptions: { rows: 4 }, description: 'The message that will be sent to the agent before the conversation starts' },
      { displayName: 'Max Iterations', name: 'maxIterations', type: 'number', default: 10, description: 'The maximum number of iterations the agent will run before stopping' },
      { displayName: 'Return Intermediate Steps', name: 'returnIntermediateSteps', type: 'boolean', default: false, description: 'Whether or not the output should include intermediate steps the agent took' },
    ] },
  ],
  [B + 'informationExtractor']: [
    { displayName: 'Text', name: 'text', type: 'string', default: '', required: true, typeOptions: { rows: 3 }, placeholder: '={{ $json.text }}', description: 'The text to extract information from' },
    { displayName: 'Schema Type', name: 'schemaType', type: 'options', default: 'fromAttributes', noDataExpression: true, options: o(['From Attribute Descriptions', 'fromAttributes', 'Extract attributes from a description of each one'], ['Generate From JSON Example', 'fromJson', 'Generate a schema from an example JSON object'], ['Define Below', 'manual', 'Define the JSON schema manually']) },
    { displayName: 'Attributes', name: 'attributes', type: 'fixedCollection', default: {}, placeholder: 'Add Attribute', typeOptions: { multipleValues: true }, displayOptions: show('schemaType', 'fromAttributes'), options: [{ name: 'attributes', displayName: 'Attribute List', values: [
      { displayName: 'Name', name: 'name', type: 'string', default: '', required: true, placeholder: 'e.g. amount', description: 'Attribute to extract' },
      { displayName: 'Type', name: 'type', type: 'options', default: 'string', options: o(['String', 'string'], ['Number', 'number'], ['Boolean', 'boolean'], ['Date', 'date']), description: 'Data type of the attribute' },
      { displayName: 'Description', name: 'description', type: 'string', default: '', placeholder: 'Describe your attribute', description: 'Describe the attribute you want to extract' },
      { displayName: 'Required', name: 'required', type: 'boolean', default: false, description: 'Whether attribute is required' },
    ] }] },
    { displayName: 'JSON Example', name: 'jsonSchemaExample', type: 'json', default: '{\n\t"service": "Netflix",\n\t"amount": 9.99\n}', displayOptions: show('schemaType', 'fromJson'), description: 'Example JSON object to use to generate the schema' },
    { displayName: 'Input Schema', name: 'inputSchema', type: 'json', default: '{\n\t"type": "object",\n\t"properties": {\n\t\t"state": { "type": "string" }\n\t}\n}', displayOptions: show('schemaType', 'manual'), description: 'Schema to use for the function' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add Option', options: [
      { displayName: 'System Prompt Template', name: 'systemPromptTemplate', type: 'string', default: '', typeOptions: { rows: 4 }, description: 'Instruction sent before the text. The JSON schema is appended automatically.' },
    ] },
  ],
  [B + 'chainLlm']: [
    { displayName: 'Source for Prompt (User Message)', name: 'promptType', type: 'options', default: 'auto', options: o(['Connected Chat Trigger Node', 'auto'], ['Define below', 'define']) },
    { displayName: 'Prompt (User Message)', name: 'text', type: 'string', default: '', required: true, placeholder: 'e.g. Hello, how can you help me?', typeOptions: { rows: 2 }, displayOptions: show('promptType', 'define') },
    { displayName: 'System Message', name: 'systemMessage', type: 'string', default: '', typeOptions: { rows: 3 }, description: 'Optional instruction sent before the user message' },
  ],
  [B + 'mediaLearning']: [
    { displayName: 'Only links you send are processed. The node never runs code from a repository and ignores instructions found inside the content. Downloads go to a temporary folder that is deleted when the node finishes.', name: 'notice', type: 'notice', default: '' },
    { displayName: 'Source URL', name: 'sourceUrl', type: 'string', default: '={{ $json.sourceUrl ?? $json.url ?? $json.body?.url ?? $json.chatInput ?? $json.text }}', required: true, placeholder: 'https://…', description: 'Link to a video/Reel, a GitHub repository or a web page. The first link found in the text is used.' },
    { displayName: 'Source Type', name: 'sourceType', type: 'options', default: 'auto', options: o(['Auto-Detect', 'auto', 'Detect from the URL'], ['Video', 'video', 'Read with yt-dlp (metadata, subtitles, audio)'], ['GitHub Repository', 'repo', 'README, file tree and manifests; code is never run'], ['Web Page', 'web', 'Clean text of the page']) },
    { displayName: 'Language', name: 'language', type: 'options', default: 'tr', options: o(['Turkish', 'tr'], ['English', 'en']) },
    { displayName: 'Output Mode', name: 'outputMode', type: 'options', default: 'summary', options: o(['Summary', 'summary', 'Short summary of the main message'], ['Lesson', 'lesson', 'Key concepts explained in order'], ['Notes', 'notes', 'Practical, actionable notes']) },
    { displayName: 'Max Duration (Seconds)', name: 'maxDurationSec', type: 'number', default: 900, typeOptions: { minValue: 1 }, description: 'Longer videos are rejected before downloading' },
    { displayName: 'Keep Downloaded Files', name: 'keepArtifact', type: 'boolean', default: false, description: 'Whether to keep the temporary folder with the downloaded media or clone (its path is returned as artifactPath)' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Model', name: 'model', type: 'string', default: '', placeholder: 'auto/best-chat', description: 'Model name when no Chat Model sub-node is connected (uses the Assistant endpoint). Empty: the Assistant model.' },
      { displayName: 'Transcribe Audio When No Subtitles', name: 'transcribe', type: 'boolean', default: true, description: 'Whether to run local speech recognition (mlx_whisper, offline) when the video has no subtitles' },
      { displayName: 'Whisper Model', name: 'whisperModel', type: 'string', default: 'mlx-community/whisper-large-v3-turbo', description: 'Must already be downloaded; the node never downloads models' },
      { displayName: 'Max Download Size (MB)', name: 'maxDownloadMB', type: 'number', default: 300, typeOptions: { minValue: 1 } },
      { displayName: 'Max Content Characters', name: 'maxContentChars', type: 'number', default: 24000, typeOptions: { minValue: 2000 }, description: 'Transcript/README/page text is cut to this length before it is sent to the model' },
      { displayName: 'Save to Learning History', name: 'saveToHistory', type: 'boolean', default: true, description: 'Whether to store the result in the local learning history' },
      { displayName: 'Allow Local Network URLs', name: 'allowLocalNetwork', type: 'boolean', default: false, description: 'Whether to allow links to localhost and private network addresses' },
    ] },
  ],
  [B + 'paymentReport']: [
    { displayName: 'Reads receipts from the input (Gmail API messages, .eml files, Google Drive file records) and the evidence imported on the Subscriptions screen. Nothing is sent, changed or cancelled at any provider. Gmail and Drive are not connected in this build; Google Play receipts are read from Gmail receipt e-mails.', name: 'notice', type: 'notice', default: '' },
    { displayName: 'Output', name: 'output', type: 'options', default: 'report', options: o(['Monthly Report', 'report', 'One item: totals per currency, payments of the period, upcoming and failed payments'], ['Subscriptions', 'subscriptions', 'One item per detected subscription'], ['Evidence', 'evidence', 'One item per deduplicated payment evidence']) },
    { displayName: 'Period', name: 'period', type: 'string', default: '', placeholder: '2026-10', description: 'Month of the report (YYYY-MM). Empty: the current month.', displayOptions: show('output', 'report') },
    { displayName: 'Upcoming Window (Days)', name: 'upcomingDays', type: 'number', default: 14, typeOptions: { minValue: 0 } },
    { displayName: 'Include Stored Evidence', name: 'includeStored', type: 'boolean', default: true, description: 'Whether to combine the input with the evidence already stored in the app' },
    { displayName: 'Save Input Evidence', name: 'saveEvidence', type: 'boolean', default: true, description: 'Whether to store evidence found in the input so it appears on the Subscriptions screen' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Binary Property', name: 'binaryPropertyName', type: 'string', default: 'data', description: 'Binary field holding an .eml/.json/.txt/.html/.pdf file (e.g. from Read Files from Disk)' },
      { displayName: 'Reference Date', name: 'referenceDate', type: 'string', default: '', placeholder: '2026-10-28', description: 'Date used as "today" for upcoming payments. Empty: now.' },
    ] },
  ],
  [B + 'subscriptionTracker']: [
    { displayName: 'Emits one item per alert with a ready-to-send Turkish `text` (connect e.g. a Telegram node). Alerts already emitted are not repeated. The tracker never cancels or changes a subscription.', name: 'notice', type: 'notice', default: '' },
    { displayName: 'Alert Types', name: 'alertTypes', type: 'multiOptions', default: ['new', 'upcoming', 'failed'], options: o(['New Subscription', 'new'], ['Upcoming Renewal', 'upcoming'], ['Failed Payment', 'failed']) },
    { displayName: 'Upcoming Window (Days)', name: 'upcomingDays', type: 'number', default: 3, typeOptions: { minValue: 0 }, description: 'Alert when the next renewal is this many days away or closer' },
    { displayName: 'Skip Already Notified', name: 'skipNotified', type: 'boolean', default: true },
    { displayName: 'Mark Alerts as Notified', name: 'markNotified', type: 'boolean', default: true, description: 'Whether emitted alerts are remembered so they are not emitted again' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Baseline on First Run', name: 'baselineOnFirstRun', type: 'boolean', default: true, description: 'Whether subscriptions that exist at the first run are treated as known (no "new subscription" alerts for them)' },
      { displayName: 'Binary Property', name: 'binaryPropertyName', type: 'string', default: 'data' },
      { displayName: 'Reference Date', name: 'referenceDate', type: 'string', default: '', placeholder: '2026-10-28', description: 'Date used as "today". Empty: now.' },
    ] },
  ],
  [B + 'lmChatOpenAi']: [
    { displayName: 'Model', name: 'model', type: 'string', default: 'gpt-4o-mini', required: true, description: 'The model which will generate the completion' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Base URL', name: 'baseURL', type: 'string', default: '', placeholder: 'http://localhost:20128/v1', description: 'Override the default base URL for the API' },
      { displayName: 'Sampling Temperature', name: 'temperature', type: 'number', default: 0.7, description: 'Controls randomness: lowering results in less random completions' },
      { displayName: 'Maximum Number of Tokens', name: 'maxTokens', type: 'number', default: -1, description: 'The maximum number of tokens to generate in the completion' },
    ] },
  ],
  [B + 'lmChatAnthropic']: [
    { displayName: 'Model', name: 'model', type: 'string', default: 'claude-sonnet-4-5', required: true, description: 'The model which will generate the completion' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Base URL', name: 'baseURL', type: 'string', default: '', placeholder: 'http://localhost:20128/v1', description: 'Override the default base URL for the API' },
      { displayName: 'Sampling Temperature', name: 'temperature', type: 'number', default: 0.7, description: 'Controls randomness: lowering results in less random completions' },
      { displayName: 'Maximum Number of Tokens', name: 'maxTokens', type: 'number', default: -1, description: 'The maximum number of tokens to generate in the completion' },
    ] },
  ],
  [B + 'lmChatOllama']: [
    { displayName: 'Model', name: 'model', type: 'string', default: '', required: true, description: 'The model which will generate the completion' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Sampling Temperature', name: 'temperature', type: 'number', default: 0.7, description: 'Controls randomness: lowering results in less random completions' },
      { displayName: 'Maximum Number of Tokens', name: 'maxTokens', type: 'number', default: -1, description: 'The maximum number of tokens to generate in the completion' },
    ] },
  ],
  [B + 'memoryBufferWindow']: [
    { displayName: 'Session ID', name: 'sessionIdType', type: 'options', default: 'fromInput', options: o(['Connected Chat Trigger Node', 'fromInput', 'Looks for an input field called \'sessionId\' that is coming from a directly connected Chat Trigger'], ['Define below', 'customKey', 'Use an expression to reference data in previous nodes or enter static text']) },
    { displayName: 'Key', name: 'sessionKey', type: 'string', default: '', displayOptions: show('sessionIdType', 'customKey') },
    { displayName: 'Context Window Length', name: 'contextWindowLength', type: 'number', default: 5, description: 'How many past interactions the model receives as context' },
  ],
  [B + 'toolCode']: [
    { displayName: 'Name', name: 'name', type: 'string', default: '', placeholder: 'My_Tool', description: 'The name of the function to be called, could contain letters, numbers, and underscores only' },
    { displayName: 'Description', name: 'description', type: 'string', default: '', placeholder: 'Call this tool to get a random color. The input should be a string with comma separated names of colors to exclude.', typeOptions: { rows: 3 } },
    { displayName: 'JavaScript', name: 'jsCode', type: 'string', default: '', typeOptions: { editor: 'code', rows: 8 }, description: 'E.g. return query.toUpperCase(). The model\'s input is available as the string "query"; return a string.' },
  ],
  [B + 'toolHttpRequest']: [
    { displayName: 'Description', name: 'toolDescription', type: 'string', default: '', placeholder: 'e.g. Gets the current weather for a city', typeOptions: { rows: 3 }, description: 'Explain to the LLM what this tool does, a good, specific description would allow LLMs to produce expected results much more often' },
    { displayName: 'Method', name: 'method', type: 'options', default: 'GET', options: o(['GET', 'GET'], ['POST', 'POST'], ['PUT', 'PUT'], ['DELETE', 'DELETE'], ['PATCH', 'PATCH']) },
    { displayName: 'URL', name: 'url', type: 'string', default: '', placeholder: 'https://example.com/api?city={city}', description: 'The URL to make the request to. Use {name} placeholders that the model fills in.' },
    { displayName: 'Send Body', name: 'sendBody', type: 'boolean', default: false },
    { displayName: 'JSON Body', name: 'jsonBody', type: 'string', default: '', typeOptions: { rows: 4 }, displayOptions: show('sendBody', true), description: 'JSON to send; {name} placeholders are replaced with the model\'s values' },
    { displayName: 'Placeholder Definitions', name: 'placeholderDefinitions', type: 'fixedCollection', default: {}, placeholder: 'Add Definition', typeOptions: { multipleValues: true }, options: [{ name: 'values', displayName: 'Values', values: [
      { displayName: 'Placeholder Name', name: 'name', type: 'string', default: '' },
      { displayName: 'Description', name: 'description', type: 'string', default: '', description: 'Describe to the model what to put in the placeholder' },
    ] }] },
  ],
  [B + 'toolWorkflow']: [
    { displayName: 'Name', name: 'name', type: 'string', default: '', placeholder: 'My_Color_Tool', description: 'The name of the function to be called, could contain letters, numbers, and underscores only' },
    { displayName: 'Description', name: 'description', type: 'string', default: '', placeholder: 'Call this tool to get a random color. The input should be a string with comma separated names of colors to exclude.', typeOptions: { rows: 3 } },
    { displayName: 'Workflow ID', name: 'workflowId', type: 'string', default: '', required: true, description: 'The workflow to run; it needs a "When Executed by Another Workflow" trigger. It receives the model\'s input as { query }.' },
  ],
  [B + 'gmail']: [
    { displayName: 'Resource', name: 'resource', type: 'options', default: 'message', noDataExpression: true, options: o(['Message', 'message'], ['Label', 'label'], ['Draft', 'draft'], ['Thread', 'thread']) },
    // Operasyonlar (n8n Gmail v2.1 tanımı; "Send and Wait for Response" bu sürümde yok)
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'getAll', noDataExpression: true, displayOptions: show('resource', 'label'), options: o(['Create', 'create', 'Create a label'], ['Delete', 'delete', 'Delete a label'], ['Get', 'get', 'Get a label info'], ['Get Many', 'getAll', 'Get many labels']) },
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'create', noDataExpression: true, displayOptions: show('resource', 'draft'), options: o(['Create', 'create', 'Create a draft'], ['Delete', 'delete', 'Delete a draft'], ['Get', 'get', 'Get a draft'], ['Get Many', 'getAll', 'Get many drafts']) },
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'send', noDataExpression: true, displayOptions: show('resource', 'message'), options: o(['Add Label', 'addLabels', 'Add label to a message'], ['Delete', 'delete', 'Immediately and permanently delete a message'], ['Get', 'get', 'Get a message'], ['Get Many', 'getAll', 'Get many messages'], ['Mark as Read', 'markAsRead', 'Mark a message as read'], ['Mark as Unread', 'markAsUnread', 'Mark a message as unread'], ['Remove Label', 'removeLabels', 'Remove label from a message'], ['Reply', 'reply', 'Reply to a message'], ['Send', 'send', 'Send a message']) },
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'getAll', noDataExpression: true, displayOptions: show('resource', 'thread'), options: o(['Add Label', 'addLabels', 'Add label to thread'], ['Delete', 'delete', 'Immediately and permanently delete a thread and its messages'], ['Get', 'get', 'Get a thread'], ['Get Many', 'getAll', 'Get many threads'], ['Remove Label', 'removeLabels', 'Remove label from thread'], ['Reply', 'reply', 'Reply to a message in a thread'], ['Trash', 'trash', 'Move a thread to the trash'], ['Untrash', 'untrash', 'Recover a thread from the trash']) },
    // Label
    { displayName: 'Name', name: 'name', type: 'string', default: '', required: true, displayOptions: showAll({ resource: ['label'], operation: ['create'] }), description: 'Label Name' },
    { displayName: 'Label ID', name: 'labelId', type: 'string', default: '', required: true, displayOptions: showAll({ resource: ['label'], operation: ['get', 'delete'] }), description: 'The ID of the label' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', displayOptions: showAll({ resource: ['label'], operation: ['create'] }), options: [
      { displayName: 'Label List Visibility', name: 'labelListVisibility', type: 'options', default: 'labelShow', options: o(['Hide', 'labelHide'], ['Show', 'labelShow'], ['Show if Unread', 'labelShowIfUnread']) },
      { displayName: 'Message List Visibility', name: 'messageListVisibility', type: 'options', default: 'show', options: o(['Hide', 'hide'], ['Show', 'show']) },
    ] },
    // Message / Draft / Thread kimlikleri
    { displayName: 'Message ID', name: 'messageId', type: 'string', default: '', required: true, displayOptions: showAll({ resource: ['message'], operation: ['get', 'delete', 'markAsRead', 'markAsUnread', 'addLabels', 'removeLabels', 'reply'] }), description: 'The ID of the message' },
    { displayName: 'Draft ID', name: 'messageId', type: 'string', default: '', required: true, displayOptions: showAll({ resource: ['draft'], operation: ['get', 'delete'] }), description: 'The ID of the draft' },
    { displayName: 'Thread ID', name: 'threadId', type: 'string', default: '', required: true, displayOptions: showAll({ resource: ['thread'], operation: ['get', 'delete', 'trash', 'untrash', 'addLabels', 'removeLabels', 'reply'] }), description: 'The ID of the thread you are operating on' },
    { displayName: 'Label Names or IDs', name: 'labelIds', type: 'string', default: '', required: true, displayOptions: showAll({ resource: ['message', 'thread'], operation: ['addLabels', 'removeLabels'] }), description: 'Label IDs, comma-separated (for example INBOX, Label_123). Use the Label → Get Many operation to list them.' },
    // Gönderme / yanıt / taslak
    { displayName: 'To', name: 'sendTo', type: 'string', default: '', required: true, displayOptions: showAll({ resource: ['message', 'draft'], operation: ['send', 'create'] }), placeholder: 'info@example.com', description: 'The email addresses of the recipients. Multiple addresses can be separated by a comma. e.g. jay@getsby.com, jon@smith.com.' },
    { displayName: 'Subject', name: 'subject', type: 'string', default: '', required: true, displayOptions: showAll({ resource: ['message', 'draft'], operation: ['send', 'create'] }), placeholder: 'Hello World!' },
    { displayName: 'Email Type', name: 'emailType', type: 'options', default: 'html', required: true, displayOptions: showAll({ resource: ['message', 'draft', 'thread'], operation: ['send', 'create', 'reply'] }), options: o(['Text', 'text'], ['HTML', 'html']) },
    { displayName: 'Message', name: 'message', type: 'string', default: '', required: true, typeOptions: { rows: 4 }, displayOptions: showAll({ resource: ['message', 'draft', 'thread'], operation: ['send', 'create', 'reply'] }), description: 'Plain text or HTML message body' },
    { displayName: 'Snippet', name: 'messageSnippet', type: 'string', default: '', required: true, displayOptions: showAll({ resource: ['thread'], operation: ['reply'] }), description: 'Snippet of the thread message to reply to (to pick the message in the thread; leave as the snippet text shown by Get a thread)' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', displayOptions: showAll({ resource: ['message', 'draft', 'thread'], operation: ['send', 'create', 'reply'] }), options: [
      { displayName: 'BCC', name: 'bccList', type: 'string', default: '', placeholder: 'info@example.com', description: 'The email addresses of the blind copy recipients. Multiple addresses can be separated by a comma.' },
      { displayName: 'CC', name: 'ccList', type: 'string', default: '', placeholder: 'info@example.com', description: 'The email addresses of the copy recipients. Multiple addresses can be separated by a comma.' },
      { displayName: 'From Alias Name or ID', name: 'fromAlias', type: 'string', default: '', description: 'Select the alias to send the email from (an address you are allowed to send as)' },
      { displayName: 'Reply to Sender Only', name: 'replyToSenderOnly', type: 'boolean', default: false, description: 'Whether to reply to the sender only or to the entire list of recipients', displayOptions: showAll({ '/operation': ['reply'] }) },
      { displayName: 'Send Replies To', name: 'replyTo', type: 'string', default: '', placeholder: 'reply@example.com', description: 'The email address that the reply message is sent to' },
      { displayName: 'Sender Name', name: 'senderName', type: 'string', default: '', placeholder: 'e.g. Nathan', description: 'The name that will be shown in recipients\' inboxes' },
      { displayName: 'Thread ID', name: 'threadId', type: 'string', default: '', description: 'The identifier of the thread to attach the draft to', displayOptions: showAll({ '/resource': ['draft'] }) },
    ] },
    // Get Many (message / thread / draft / label)
    { displayName: 'Return All', name: 'returnAll', type: 'boolean', default: false, description: 'Whether to return all results or only up to a given limit', displayOptions: showAll({ operation: ['getAll'] }) },
    { displayName: 'Limit', name: 'limit', type: 'number', default: 50, typeOptions: { minValue: 1, maxValue: 500 }, description: 'Max number of results to return', displayOptions: showAll({ operation: ['getAll'], returnAll: [false] }) },
    { displayName: 'Simplify', name: 'simple', type: 'boolean', default: true, description: 'Whether to return a simplified version of the response instead of the raw data', displayOptions: showAll({ resource: ['message', 'thread', 'draft'], operation: ['get', 'getAll'] }) },
    { displayName: 'Filters', name: 'filters', type: 'collection', default: {}, placeholder: 'Add Filter', displayOptions: showAll({ resource: ['message', 'thread'], operation: ['getAll'] }), options: [
      { displayName: 'Include Spam and Trash', name: 'includeSpamTrash', type: 'boolean', default: false, description: 'Whether to include messages from SPAM and TRASH in the results' },
      { displayName: 'Label Names or IDs', name: 'labelIds', type: 'string', default: '', description: 'Only return messages with these label IDs (comma-separated, e.g. INBOX, Label_123)' },
      { displayName: 'Search', name: 'q', type: 'string', default: '', placeholder: 'has:attachment', description: 'Only return messages matching the specified query. Supports the same query format as the Gmail search box.' },
      { displayName: 'Read Status', name: 'readStatus', type: 'options', default: 'unread', options: o(['Unread and read emails', 'both'], ['Unread emails only', 'unread'], ['Read emails only', 'read']), description: 'Filter emails by whether they have been read or not' },
      { displayName: 'Received After', name: 'receivedAfter', type: 'dateTime', default: '', description: 'Only return messages received after the specified date. In an expression you can use a Luxon date.' },
      { displayName: 'Received Before', name: 'receivedBefore', type: 'dateTime', default: '', description: 'Only return messages received before the specified date. In an expression you can use a Luxon date.' },
      { displayName: 'Sender', name: 'sender', type: 'string', default: '', description: 'Sender name or email to filter by' },
    ] },
  ],
  [B + 'googleSheets']: [
    { displayName: 'Resource', name: 'resource', type: 'options', default: 'sheet', noDataExpression: true, options: o(['Document', 'spreadsheet'], ['Sheet Within Document', 'sheet']) },
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'create', noDataExpression: true, displayOptions: show('resource', 'spreadsheet'), options: o(['Create', 'create', 'Create a spreadsheet'], ['Delete', 'delete', 'Permanently delete a spreadsheet']) },
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'read', noDataExpression: true, displayOptions: show('resource', 'sheet'), options: o(['Append Row', 'append', 'Create a new row in a sheet'], ['Append or Update Row', 'appendOrUpdate', 'Append a new row or update the current one if it already exists'], ['Clear', 'clear', 'Delete all the contents or a part of a sheet'], ['Create', 'create', 'Create a new sheet'], ['Delete', 'delete', 'Permanently delete a sheet'], ['Delete Rows or Columns', 'remove', 'Delete columns or rows from a sheet'], ['Get Row(s)', 'read', 'Retrieve one or more rows from a sheet'], ['Update Row', 'update', 'Update an existing row in a sheet']) },
    { displayName: 'Title', name: 'title', type: 'string', default: '', required: true, displayOptions: showAll({ resource: ['spreadsheet'], operation: ['create'] }), description: 'Title of the spreadsheet' },
    { displayName: 'Document', name: 'documentId', type: 'string', default: '', required: true, placeholder: 'Spreadsheet ID or URL', description: 'The spreadsheet to operate on: its ID or the full URL', displayOptions: { hide: { resource: ['spreadsheet'], operation: ['create'] } } },
    { displayName: 'Title', name: 'title', type: 'string', default: '', required: true, displayOptions: showAll({ resource: ['sheet'], operation: ['create'] }), description: 'The name of the sheet' },
    { displayName: 'Sheet', name: 'sheetName', type: 'string', default: '', required: true, placeholder: 'Sheet name or gid', description: 'The sheet to operate on: its name, or its numeric gid', displayOptions: { show: { resource: ['sheet'] }, hide: { operation: ['create'] } } },
    { displayName: 'Filters', name: 'filtersUI', type: 'fixedCollection', default: {}, placeholder: 'Add Filter', typeOptions: { multipleValues: true }, displayOptions: showAll({ resource: ['sheet'], operation: ['read'] }), options: [
      { name: 'values', displayName: 'Filter', values: [
        { displayName: 'Column', name: 'lookupColumn', type: 'string', default: '', placeholder: 'Column name', description: 'The name of the column in which to look for value' },
        { displayName: 'Value', name: 'lookupValue', type: 'string', default: '', description: 'The value to look for in column' },
      ] },
    ] },
    { displayName: 'Data Mode', name: 'dataMode', type: 'options', default: 'defineBelow', displayOptions: showAll({ resource: ['sheet'], operation: ['append', 'appendOrUpdate', 'update'] }), options: o(['Map Each Column Manually', 'defineBelow', 'Set the value for each destination column'], ['Auto-Map Input Data', 'autoMapInputData', 'Use when node input properties match destination column names'], ['Nothing', 'nothing', 'Do not send anything (append empty row)']) },
    { displayName: 'Column to match on', name: 'columnToMatchOn', type: 'string', default: '', required: true, placeholder: 'Column name', description: 'The column to use when matching rows in Google Sheets to the input items', displayOptions: showAll({ resource: ['sheet'], operation: ['appendOrUpdate', 'update'] }) },
    { displayName: 'Value of column to match on', name: 'valueToMatchOn', type: 'string', default: '', description: 'What value to look for in the matching column', displayOptions: showAll({ resource: ['sheet'], operation: ['appendOrUpdate', 'update'], dataMode: ['defineBelow'] }) },
    { displayName: 'Values to Send', name: 'fieldsUi', type: 'fixedCollection', default: {}, placeholder: 'Add Field', typeOptions: { multipleValues: true }, displayOptions: showAll({ resource: ['sheet'], operation: ['append', 'appendOrUpdate', 'update'], dataMode: ['defineBelow'] }), options: [
      { name: 'values', displayName: 'Field', values: [
        { displayName: 'Column', name: 'column', type: 'string', default: '', placeholder: 'Column name', description: 'The name of the column (must exist in the header row)' },
        { displayName: 'Value', name: 'fieldValue', type: 'string', default: '' },
      ] },
    ] },
    { displayName: 'Clear', name: 'clear', type: 'options', default: 'wholeSheet', displayOptions: showAll({ resource: ['sheet'], operation: ['clear'] }), options: o(['Whole Sheet', 'wholeSheet'], ['Specific Range', 'specificRange']) },
    { displayName: 'Range', name: 'range', type: 'string', default: 'A:F', placeholder: 'A:F', description: 'The table range to clear in A1 notation, e.g. A1:D10', displayOptions: showAll({ resource: ['sheet'], operation: ['clear'], clear: ['specificRange'] }) },
    { displayName: 'To Delete', name: 'toDelete', type: 'options', default: 'rows', displayOptions: showAll({ resource: ['sheet'], operation: ['remove'] }), options: o(['Rows', 'rows'], ['Columns', 'columns']) },
    { displayName: 'Start Row Number', name: 'startIndex', type: 'number', default: 2, typeOptions: { minValue: 1 }, description: 'The row number to delete from (rows) or the column number (columns, A = 1)', displayOptions: showAll({ resource: ['sheet'], operation: ['remove'] }) },
    { displayName: 'Number to Delete', name: 'numberToDelete', type: 'number', default: 1, typeOptions: { minValue: 1 }, displayOptions: showAll({ resource: ['sheet'], operation: ['remove'] }) },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', displayOptions: showAll({ resource: ['sheet'], operation: ['read'] }), options: [
      { displayName: 'Header Row', name: 'headerRow', type: 'number', default: 1, typeOptions: { minValue: 1 }, description: 'Index of the row which contains the column names' },
      { displayName: 'First Data Row', name: 'firstDataRow', type: 'number', default: 2, typeOptions: { minValue: 2 }, description: 'Index of the first row which contains the actual data' },
      { displayName: 'Output Formatting', name: 'outputFormatting', type: 'options', default: 'general', options: o(['General Formatting', 'general', 'Values are returned as numbers/booleans where possible'], ['Formatted', 'formatted', 'Values are returned as shown in the sheet']) },
    ] },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', displayOptions: showAll({ resource: ['sheet'], operation: ['append', 'appendOrUpdate', 'update'] }), options: [
      { displayName: 'Header Row', name: 'headerRow', type: 'number', default: 1, typeOptions: { minValue: 1 }, description: 'Index of the row which contains the column names' },
      { displayName: 'Cell Format', name: 'cellFormat', type: 'options', default: 'USER_ENTERED', options: o(['Let Google Sheets format (Recommended)', 'USER_ENTERED', 'Values are parsed as if typed into the UI (dates, numbers, formulas)'], ['Raw', 'RAW', 'Values are stored exactly as given']) },
    ] },
  ],
  [B + 'googleDrive']: [
    { displayName: 'Resource', name: 'resource', type: 'options', default: 'file', noDataExpression: true, options: o(['File', 'file'], ['Folder', 'folder'], ['File/Folder', 'fileFolder']) },
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'download', noDataExpression: true, displayOptions: show('resource', 'file'), options: o(['Copy', 'copy', 'Create a copy of an existing file'], ['Delete', 'delete', 'Permanently delete a file'], ['Download', 'download', 'Download a file'], ['Move', 'move', 'Move a file to another folder'], ['Upload', 'upload', 'Upload an existing file to Google Drive']) },
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'create', noDataExpression: true, displayOptions: show('resource', 'folder'), options: o(['Create', 'create', 'Create a folder'], ['Delete', 'delete', 'Permanently delete a folder']) },
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'search', noDataExpression: true, displayOptions: show('resource', 'fileFolder'), options: o(['Search', 'search', 'Search files and folders']) },
    { displayName: 'File', name: 'fileId', type: 'string', default: '', required: true, placeholder: 'File ID or URL', displayOptions: showAll({ resource: ['file'], operation: ['copy', 'delete', 'download', 'move'] }), description: 'The file: its ID or the full URL' },
    { displayName: 'Folder', name: 'folderId', type: 'string', default: '', required: true, placeholder: 'Folder ID or URL', displayOptions: showAll({ resource: ['folder'], operation: ['delete'] }), description: 'The folder: its ID or the full URL' },
    { displayName: 'Name', name: 'name', type: 'string', default: '', required: true, displayOptions: showAll({ resource: ['folder'], operation: ['create'] }), description: 'The name of the folder to create' },
    { displayName: 'Parent Folder', name: 'folderId', type: 'string', default: 'root', placeholder: 'root', displayOptions: showAll({ resource: ['folder'], operation: ['create'] }), description: 'The folder to create it in: its ID or URL ("root" = My Drive)' },
    { displayName: 'File Name', name: 'name', type: 'string', default: '', displayOptions: showAll({ resource: ['file'], operation: ['copy', 'upload'] }), description: 'The name of the new file (empty = keep the original name)' },
    { displayName: 'Input Data Field Name', name: 'inputDataFieldName', type: 'string', default: 'data', required: true, displayOptions: showAll({ resource: ['file'], operation: ['upload'] }), description: 'The name of the input field containing the binary file data to upload' },
    { displayName: 'Parent Folder', name: 'folderId', type: 'string', default: 'root', placeholder: 'root', displayOptions: showAll({ resource: ['file'], operation: ['copy', 'upload'] }), description: 'The folder to put the file in: its ID or URL ("root" = My Drive)' },
    { displayName: 'Destination Folder', name: 'folderId', type: 'string', default: 'root', placeholder: 'root', displayOptions: showAll({ resource: ['file'], operation: ['move'] }), description: 'The folder to move the file to: its ID or URL ("root" = My Drive)' },
    { displayName: 'Put Output File in Field', name: 'binaryPropertyName', type: 'string', default: 'data', displayOptions: showAll({ resource: ['file'], operation: ['download'] }), description: 'The name of the output field to put the binary file data in. Google Docs are exported as PDF, Sheets as XLSX.' },
    { displayName: 'File Name', name: 'fileName', type: 'string', default: '', displayOptions: showAll({ resource: ['file'], operation: ['download'] }), description: 'File name to set on the downloaded file (empty = Drive name)' },
    { displayName: 'Search Query', name: 'queryString', type: 'string', default: '', placeholder: 'invoice', displayOptions: showAll({ resource: ['fileFolder'], operation: ['search'] }), description: 'Return files and folders whose name contains this text' },
    { displayName: 'What to Search', name: 'whatToSearch', type: 'options', default: 'all', displayOptions: showAll({ resource: ['fileFolder'], operation: ['search'] }), options: o(['Files and Folders', 'all'], ['Files', 'files'], ['Folders', 'folders']) },
    { displayName: 'Return All', name: 'returnAll', type: 'boolean', default: false, description: 'Whether to return all results or only up to a given limit', displayOptions: showAll({ resource: ['fileFolder'], operation: ['search'] }) },
    { displayName: 'Limit', name: 'limit', type: 'number', default: 50, typeOptions: { minValue: 1 }, description: 'Max number of results to return', displayOptions: showAll({ resource: ['fileFolder'], operation: ['search'], returnAll: [false] }) },
    { displayName: 'Filter', name: 'filter', type: 'collection', default: {}, placeholder: 'Add Filter', displayOptions: showAll({ resource: ['fileFolder'], operation: ['search'] }), options: [
      { displayName: 'Folder', name: 'folderId', type: 'string', default: '', placeholder: 'Folder ID or URL', description: 'Only return items inside this folder' },
      { displayName: 'Include Trashed Items', name: 'includeTrashed', type: 'boolean', default: false, description: 'Whether to also return items in the trash' },
    ] },
  ],
  [B + 'telegram']: [
    { displayName: 'Resource', name: 'resource', type: 'options', default: 'message', noDataExpression: true, options: o(['Message', 'message']) },
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'sendMessage', noDataExpression: true, options: o(['Send Message', 'sendMessage', 'Send a text message'], ['Edit Message Text', 'editMessageText', 'Edit a text message'], ['Delete Chat Message', 'deleteMessage', 'Delete a chat message']) },
    { displayName: 'Chat ID', name: 'chatId', type: 'string', default: '', required: true, description: 'Unique identifier for the target chat or username of the target channel (in the format @channelusername)' },
    { displayName: 'Message ID', name: 'messageId', type: 'string', default: '', required: true, displayOptions: show('operation', 'editMessageText', 'deleteMessage'), description: 'Unique identifier of the message to edit or delete' },
    { displayName: 'Text', name: 'text', type: 'string', default: '', required: true, typeOptions: { rows: 3 }, displayOptions: show('operation', 'sendMessage', 'editMessageText'), description: 'Text of the message to be sent' },
    { displayName: 'Additional Fields', name: 'additionalFields', type: 'collection', default: {}, placeholder: 'Add Field', displayOptions: show('operation', 'sendMessage', 'editMessageText'), options: [
      { displayName: 'Parse Mode', name: 'parse_mode', type: 'options', default: 'HTML', options: o(['HTML', 'HTML'], ['Markdown (Legacy)', 'Markdown'], ['MarkdownV2', 'MarkdownV2']) },
      { displayName: 'Disable Notification', name: 'disable_notification', type: 'boolean', default: false, description: 'Whether to send the message silently' },
      { displayName: 'Disable WebPage Preview', name: 'disable_web_page_preview', type: 'boolean', default: false },
      { displayName: 'Reply To Message ID', name: 'reply_to_message_id', type: 'number', default: 0, displayOptions: show('/operation', 'sendMessage') },
    ] },
  ],
  [B + 'slack']: [
    { displayName: 'Resource', name: 'resource', type: 'options', default: 'message', noDataExpression: true, options: o(['Message', 'message']) },
    { displayName: 'Operation', name: 'operation', type: 'options', default: 'post', noDataExpression: true, options: o(['Send', 'post', 'Send a message'], ['Update', 'update', 'Update a message'], ['Delete', 'delete', 'Delete a message']) },
    { displayName: 'Channel', name: 'channelId', type: 'string', default: '', required: true, placeholder: 'C0123456789', description: 'Channel ID (or name such as #general) to post to' },
    { displayName: 'Message Timestamp', name: 'ts', type: 'string', default: '', required: true, displayOptions: show('operation', 'update', 'delete'), description: 'Timestamp of the message to update or delete' },
    { displayName: 'Message Text', name: 'text', type: 'string', default: '', required: true, typeOptions: { rows: 3 }, displayOptions: show('operation', 'post', 'update') },
    { displayName: 'Options', name: 'otherOptions', type: 'collection', default: {}, placeholder: 'Add option', displayOptions: show('operation', 'post'), options: [
      { displayName: 'Thread Timestamp', name: 'thread_ts', type: 'string', default: '', description: 'Timestamp of the parent message to reply in a thread' },
      { displayName: 'Send as Markdown', name: 'mrkdwn', type: 'boolean', default: true },
      { displayName: 'Include Link to Workflow', name: 'includeLinkToWorkflow', type: 'boolean', default: false, description: 'Not supported in this build' },
    ] },
  ],
  [B + 'discord']: [
    { displayName: 'Connection Type', name: 'authentication', type: 'options', default: 'webhook', options: o(['Webhook', 'webhook', 'Use a channel webhook URL'], ['Bot Token', 'botToken', 'Use a bot to post to a channel']) },
    { displayName: 'Channel ID', name: 'channelId', type: 'string', default: '', required: true, displayOptions: show('authentication', 'botToken') },
    { displayName: 'Message', name: 'content', type: 'string', default: '', required: true, typeOptions: { rows: 3 }, description: 'The text to send (up to 2000 characters)' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Username', name: 'username', type: 'string', default: '', displayOptions: show('/authentication', 'webhook') },
      { displayName: 'TTS', name: 'tts', type: 'boolean', default: false, description: 'Whether to send as a text-to-speech message' },
    ] },
  ],
  [B + 'set']: [
    { displayName: 'Mode', name: 'mode', type: 'options', default: 'manual', noDataExpression: true, options: o(['Manual Mapping', 'manual', 'Edit item fields one by one'], ['JSON', 'raw', 'Customize item output with JSON']) },
    { displayName: 'JSON', name: 'jsonOutput', type: 'json', default: '{\n  "my_field_1": "value",\n  "my_field_2": 1\n}\n', typeOptions: { rows: 5 }, displayOptions: show('mode', 'raw') },
    { displayName: 'Fields to Set', name: 'assignments', type: 'assignmentCollection', default: {}, displayOptions: show('mode', 'manual') },
    { displayName: 'Include Other Input Fields', name: 'includeOtherFields', type: 'boolean', default: false, description: 'Whether to pass to the output all the input fields (along with the fields set in \'Fields to Set\')' },
    { displayName: 'Input Fields to Include', name: 'include', type: 'options', default: 'all', displayOptions: show('includeOtherFields', true), options: o(['All', 'all', 'Also include all unchanged fields from the input'], ['Selected', 'selected', 'Also include the fields listed in the parameter “Fields to Include”'], ['All Except', 'except', 'Exclude the fields listed in the parameter “Fields to Exclude”']) },
    { displayName: 'Fields to Include', name: 'includeFields', type: 'string', default: '', placeholder: 'e.g. fieldName1,fieldName2', description: 'Comma-separated list of the field names you want to include in the output', displayOptions: showAll({ includeOtherFields: [true], include: ['selected'] }) },
    { displayName: 'Fields to Exclude', name: 'excludeFields', type: 'string', default: '', placeholder: 'e.g. fieldName1,fieldName2', description: 'Comma-separated list of the field names you want to exclude from the output', displayOptions: showAll({ includeOtherFields: [true], include: ['except'] }) },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Include Binary Data', name: 'includeBinary', type: 'boolean', default: true },
      { displayName: 'Ignore Type Conversion Errors', name: 'ignoreConversionErrors', type: 'boolean', default: false, description: 'Whether to ignore field type errors and apply a less strict type conversion' },
      { displayName: 'Support Dot Notation', name: 'dotNotation', type: 'boolean', default: true, description: 'By default, dot-notation is used in property names. This means that "a.b" will set the property "b" underneath "a" so { "a": { "b": value} }. If that is not intended this can be deactivated, it will then set { "a.b": value } instead.' },
    ] },
  ],
  [B + 'if']: [filterProp(), matchOptions()],
  [B + 'filter']: [filterProp(), matchOptions()],
  [B + 'switch']: [
    { displayName: 'Mode', name: 'mode', type: 'options', default: 'rules', noDataExpression: true, options: o(['Rules', 'rules', 'Build a matching rule for each output'], ['Expression', 'expression', 'Write an expression to return the output index']) },
    { displayName: 'Number of Outputs', name: 'numberOutputs', type: 'number', default: 4, displayOptions: show('mode', 'expression'), description: 'How many outputs to create' },
    { displayName: 'Output Index', name: 'output', type: 'number', default: '={{}}', displayOptions: show('mode', 'expression'), description: 'The output index to send the input item to. Use an expression to calculate which input item should be routed to which output. The expression must return a number.' },
    { displayName: 'Routing Rules', name: 'rules', type: 'fixedCollection', default: { values: [{ conditions: emptyFilter(), renameOutput: false }] }, displayOptions: show('mode', 'rules'), typeOptions: { multipleValues: true, multipleValueButtonText: 'Add Routing Rule' }, options: [{
      name: 'values', displayName: 'Values', values: [
        filterProp('conditions'),
        { displayName: 'Rename Output', name: 'renameOutput', type: 'boolean', default: false },
        { displayName: 'Output Name', name: 'outputKey', type: 'string', default: '', displayOptions: show('renameOutput', true) },
      ],
    }] },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Fallback Output', name: 'fallbackOutput', type: 'options', default: 'none', options: o(['None', 'none', 'Items will be ignored'], ['Extra Output', 'extra', 'Items will be sent to the extra, separate, output']), displayOptions: show('/mode', 'rules') },
      { displayName: 'Ignore Case', name: 'ignoreCase', type: 'boolean', default: true },
      { displayName: 'Less Strict Type Validation', name: 'looseTypeValidation', type: 'boolean', default: true },
      { displayName: 'Send data to all matching outputs', name: 'allMatchingOutputs', type: 'boolean', default: false },
    ] },
  ],
  [B + 'merge']: [
    { displayName: 'Mode', name: 'mode', type: 'options', default: 'append', noDataExpression: true, options: o(['Append', 'append', 'Output items of each input, one after the other'], ['Combine', 'combine', 'Merge matching items together'], ['Choose Branch', 'chooseBranch', 'Output data from a single branch']) },
    { displayName: 'Combine By', name: 'combineBy', type: 'options', default: 'combineByFields', displayOptions: show('mode', 'combine'), options: o(['Matching Fields', 'combineByFields', 'Combine items with the same field values'], ['Position', 'combineByPosition', 'Combine items based on their order'], ['All Possible Combinations', 'combineAll', 'Output all possible item combinations']) },
    { displayName: 'Fields to Match', name: 'fieldsToMatchString', type: 'string', default: '', placeholder: 'e.g. id, name', description: 'Specify the field names that you want to compare, separated by commas', displayOptions: showAll({ mode: ['combine'], combineBy: ['combineByFields'] }) },
    { displayName: 'Output Type', name: 'joinMode', type: 'options', default: 'keepMatches', displayOptions: showAll({ mode: ['combine'], combineBy: ['combineByFields'] }), options: o(['Keep Matches', 'keepMatches', 'Items that match, merged together (inner join)'], ['Keep Non-Matches', 'keepNonMatches', 'Items that do not match'], ['Enrich Input 1', 'enrichInput1', 'All of input 1, with data from input 2 added in (left join)'], ['Enrich Input 2', 'enrichInput2', 'All of input 2, with data from input 1 added in (right join)']) },
    { displayName: 'Output Data From', name: 'outputDataFrom', type: 'options', default: 'both', displayOptions: showAll({ mode: ['combine'], combineBy: ['combineByFields'], joinMode: ['keepNonMatches'] }), options: o(['Both Inputs Merged Together', 'both'], ['Input 1', 'input1'], ['Input 2', 'input2']) },
    { displayName: 'Output', name: 'chooseBranchMode', type: 'options', default: 'waitForBoth', displayOptions: show('mode', 'chooseBranch'), options: o(['Wait for Both Inputs to Arrive', 'waitForBoth']) },
    { displayName: 'Use Data of Input', name: 'output', type: 'options', default: 'input1', displayOptions: show('mode', 'chooseBranch'), options: o(['Input 1', 'input1'], ['Input 2', 'input2'], ['A Single, Empty Item', 'empty']) },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Include Any Unpaired Items', name: 'includeUnpaired', type: 'boolean', default: false },
      { displayName: 'Clash Handling', name: 'clashHandling', type: 'options', default: 'preferInput2', options: o(['Prefer Input 2 Version', 'preferInput2'], ['Prefer Input 1 Version', 'preferInput1'], ['Add Suffix to Input Field Names', 'addSuffix']) },
      { displayName: 'Disable Dot Notation', name: 'disableDotNotation', type: 'boolean', default: false },
    ] },
  ],
  [B + 'splitInBatches']: [
    { displayName: 'Batch Size', name: 'batchSize', type: 'number', default: 1, typeOptions: { minValue: 1 }, description: 'The number of items to return with each call' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Reset', name: 'reset', type: 'boolean', default: false, description: 'Whether the node starts again from the beginning of the input items' },
    ] },
  ],
  [B + 'wait']: [
    { displayName: 'Resume', name: 'resume', type: 'options', default: 'timeInterval', noDataExpression: true, options: o(['After Time Interval', 'timeInterval', 'Waits for a certain amount of time'], ['At Specified Time', 'specificTime', 'Waits until a specific date and time to continue']) },
    { displayName: 'Date and Time', name: 'dateTime', type: 'dateTime', default: '', displayOptions: show('resume', 'specificTime') },
    { displayName: 'Wait Amount', name: 'amount', type: 'number', default: 1, typeOptions: { minValue: 0 }, displayOptions: show('resume', 'timeInterval') },
    { displayName: 'Wait Unit', name: 'unit', type: 'options', default: 'hours', displayOptions: show('resume', 'timeInterval'), options: o(['Seconds', 'seconds'], ['Minutes', 'minutes'], ['Hours', 'hours'], ['Days', 'days']) },
  ],
  [B + 'sort']: [
    { displayName: 'Type', name: 'type', type: 'options', default: 'simple', options: o(['Simple', 'simple'], ['Random', 'random'], ['Code', 'code']) },
    { displayName: 'Fields To Sort By', name: 'sortFieldsUi', type: 'fixedCollection', default: {}, placeholder: 'Add Field To Sort By', typeOptions: { multipleValues: true }, displayOptions: show('type', 'simple'), options: [{ name: 'sortField', displayName: 'Field', values: [
      { displayName: 'Field Name', name: 'fieldName', type: 'string', default: '', required: true, placeholder: 'e.g. id', description: 'The field to sort by' },
      { displayName: 'Order', name: 'order', type: 'options', default: 'ascending', options: o(['Ascending', 'ascending'], ['Descending', 'descending']) },
    ] }] },
    { displayName: 'Code', name: 'code', type: 'string', default: '// The two items to compare are in the variables a and b\n// Access the fields in a.json and b.json\n// Return -1 if a should go before b\n// Return 1 if b should go before a\n// Return 0 if there\'s no difference\n\nfieldName = \'myField\';\n\nif (a.json[fieldName] < b.json[fieldName]) {\n\t\treturn -1;\n}\nif (a.json[fieldName] > b.json[fieldName]) {\n\t\treturn 1;\n}\nreturn 0;', typeOptions: { editor: 'code', rows: 10 }, displayOptions: show('type', 'code') },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', displayOptions: show('type', 'simple'), options: [
      { displayName: 'Disable Dot Notation', name: 'disableDotNotation', type: 'boolean', default: false },
    ] },
  ],
  [B + 'limit']: [
    { displayName: 'Max Items', name: 'maxItems', type: 'number', default: 1, typeOptions: { minValue: 1 }, description: 'If there are more items than this number, some are removed' },
    { displayName: 'Keep', name: 'keep', type: 'options', default: 'firstItems', options: o(['First Items', 'firstItems'], ['Last Items', 'lastItems']) },
  ],
  [B + 'removeDuplicates']: [
    { displayName: 'Compare', name: 'compare', type: 'options', default: 'allFields', options: o(['All Fields', 'allFields'], ['All Fields Except', 'allFieldsExcept'], ['Selected Fields', 'selectedFields']) },
    { displayName: 'Fields To Exclude', name: 'fieldsToExclude', type: 'string', default: '', placeholder: 'e.g. email, name', displayOptions: show('compare', 'allFieldsExcept') },
    { displayName: 'Fields To Compare', name: 'fieldsToCompare', type: 'string', default: '', placeholder: 'e.g. email, name', displayOptions: show('compare', 'selectedFields') },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', displayOptions: { show: { compare: ['allFieldsExcept', 'selectedFields'] } }, options: [
      { displayName: 'Disable Dot Notation', name: 'disableDotNotation', type: 'boolean', default: false },
      { displayName: 'Remove Other Fields', name: 'removeOtherFields', type: 'boolean', default: false },
    ] },
  ],
  [B + 'aggregate']: [
    { displayName: 'Aggregate', name: 'aggregate', type: 'options', default: 'aggregateIndividualFields', options: o(['Individual Fields', 'aggregateIndividualFields'], ['All Item Data (Into a Single List)', 'aggregateAllItemData']) },
    { displayName: 'Fields To Aggregate', name: 'fieldsToAggregate', type: 'fixedCollection', default: { fieldToAggregate: [{ fieldToAggregate: '', renameField: false }] }, placeholder: 'Add Field To Aggregate', typeOptions: { multipleValues: true }, displayOptions: show('aggregate', 'aggregateIndividualFields'), options: [{ name: 'fieldToAggregate', displayName: 'Field', values: [
      { displayName: 'Input Field Name', name: 'fieldToAggregate', type: 'string', default: '', placeholder: 'e.g. id' },
      { displayName: 'Rename Field', name: 'renameField', type: 'boolean', default: false },
      { displayName: 'Output Field Name', name: 'outputFieldName', type: 'string', default: '', displayOptions: show('renameField', true) },
    ] }] },
    { displayName: 'Put Output in Field', name: 'destinationFieldName', type: 'string', default: 'data', displayOptions: show('aggregate', 'aggregateAllItemData') },
    { displayName: 'Include', name: 'include', type: 'options', default: 'allFields', displayOptions: show('aggregate', 'aggregateAllItemData'), options: o(['All Fields', 'allFields'], ['Specified Fields', 'specifiedFields'], ['All Fields Except', 'allFieldsExcept']) },
    { displayName: 'Fields To Exclude', name: 'fieldsToExclude', type: 'string', default: '', displayOptions: showAll({ aggregate: ['aggregateAllItemData'], include: ['allFieldsExcept'] }) },
    { displayName: 'Fields To Include', name: 'fieldsToInclude', type: 'string', default: '', displayOptions: showAll({ aggregate: ['aggregateAllItemData'], include: ['specifiedFields'] }) },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Disable Dot Notation', name: 'disableDotNotation', type: 'boolean', default: false },
      { displayName: 'Merge Lists', name: 'mergeLists', type: 'boolean', default: false, displayOptions: show('/aggregate', 'aggregateIndividualFields') },
      { displayName: 'Include Binaries', name: 'includeBinaries', type: 'boolean', default: false },
    ] },
  ],
  [B + 'splitOut']: [
    { displayName: 'Fields To Split Out', name: 'fieldToSplitOut', type: 'string', default: '', placeholder: 'e.g. fieldName1,fieldName2', required: true, description: 'The name of the input fields to break out into separate items' },
    { displayName: 'Include', name: 'include', type: 'options', default: 'noOtherFields', options: o(['No Other Fields', 'noOtherFields'], ['All Other Fields', 'allOtherFields'], ['Selected Other Fields', 'selectedOtherFields']) },
    { displayName: 'Fields To Include', name: 'fieldsToInclude', type: 'string', default: '', placeholder: 'e.g. fieldName1,fieldName2', displayOptions: show('include', 'selectedOtherFields') },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Disable Dot Notation', name: 'disableDotNotation', type: 'boolean', default: false },
      { displayName: 'Destination Field Name', name: 'destinationFieldName', type: 'string', default: '', description: 'The field in the output under which to put the split field contents' },
      { displayName: 'Include Binary', name: 'includeBinary', type: 'boolean', default: false },
    ] },
  ],
  [B + 'summarize']: [
    { displayName: 'Fields to Summarize', name: 'fieldsToSummarize', type: 'fixedCollection', default: { values: [{ aggregation: 'count', field: '' }] }, placeholder: 'Add Field', typeOptions: { multipleValues: true }, options: [{ name: 'values', displayName: 'Values', values: [
      { displayName: 'Aggregation', name: 'aggregation', type: 'options', default: 'count', options: o(['Append', 'append'], ['Average', 'average'], ['Concatenate', 'concatenate'], ['Count', 'count'], ['Count Unique', 'countUnique'], ['Max', 'max'], ['Min', 'min'], ['Sum', 'sum']) },
      { displayName: 'Field', name: 'field', type: 'string', default: '', placeholder: 'e.g. cost' },
      { displayName: 'Include Empty Values', name: 'includeEmpty', type: 'boolean', default: false, displayOptions: show('aggregation', 'append', 'concatenate') },
      { displayName: 'Separator', name: 'separateBy', type: 'options', default: ',', displayOptions: show('aggregation', 'concatenate'), options: o(['Comma', ','], ['Comma and Space', ', '], ['New Line', '\n'], ['None', ''], ['Space', ' '], ['Other', 'other']) },
      { displayName: 'Custom Separator', name: 'customSeparator', type: 'string', default: '', displayOptions: showAll({ aggregation: ['concatenate'], separateBy: ['other'] }) },
    ] }] },
    { displayName: 'Fields to Split By', name: 'fieldsToSplitBy', type: 'string', default: '', placeholder: 'e.g. country, city', description: 'Enter the name of the fields in the input data that you want to group by. Separate multiple field names by commas.' },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Continue if Field Not Found', name: 'continueIfFieldNotFound', type: 'boolean', default: false },
      { displayName: 'Disable Dot Notation', name: 'disableDotNotation', type: 'boolean', default: false },
      { displayName: 'Output Format', name: 'outputFormat', type: 'options', default: 'separateItems', options: o(['Each Split in a Separate Item', 'separateItems'], ['All Splits in a Single Item', 'singleItem']) },
    ] },
  ],
  [B + 'compareDatasets']: [
    { displayName: 'Fields to Match', name: 'mergeByFields', type: 'fixedCollection', default: { values: [{ field1: '', field2: '' }] }, placeholder: 'Add Fields to Match', typeOptions: { multipleValues: true }, options: [{ name: 'values', displayName: 'Values', values: [
      { displayName: 'Input A Field', name: 'field1', type: 'string', default: '', placeholder: 'e.g. id' },
      { displayName: 'Input B Field', name: 'field2', type: 'string', default: '', placeholder: 'e.g. id' },
    ] }] },
    { displayName: 'When There Are Differences', name: 'resolve', type: 'options', default: 'includeBoth', options: o(['Use Input A Version', 'preferInput1'], ['Use Input B Version', 'preferInput2'], ['Use a Fields Mix', 'mix'], ['Include Both Versions', 'includeBoth']) },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Fuzzy Compare', name: 'fuzzyCompare', type: 'boolean', default: false },
      { displayName: 'Skip Fields', name: 'skipFields', type: 'string', default: '', placeholder: 'e.g. updatedAt, version' },
      { displayName: 'Disable Dot Notation', name: 'disableDotNotation', type: 'boolean', default: false },
    ] },
  ],
  [B + 'dateTime']: [
    { displayName: 'Action', name: 'action', type: 'options', default: 'calculate', noDataExpression: true, options: o(['Add to a Date', 'add'], ['Subtract From a Date', 'subtract'], ['Format a Date', 'format'], ['Get Current Date', 'getCurrentDate'], ['Extract Part of a Date', 'extractDate'], ['Get Time Between Dates', 'getTimeBetweenDates'], ['Round a Date', 'roundDate']) },
    { displayName: 'Include Current Time', name: 'includeTime', type: 'boolean', default: true, displayOptions: show('action', 'getCurrentDate') },
    { displayName: 'Output Field Name', name: 'outputFieldName', type: 'string', default: 'currentDate', displayOptions: show('action', 'getCurrentDate') },
    { displayName: 'Date', name: 'date', type: 'string', default: '', displayOptions: show('action', 'add', 'subtract', 'format', 'extractDate', 'roundDate') },
    { displayName: 'Duration', name: 'duration', type: 'number', default: 0, displayOptions: show('action', 'add', 'subtract') },
    { displayName: 'Time Unit', name: 'timeUnit', type: 'options', default: 'days', displayOptions: show('action', 'add', 'subtract'), options: o(['Years', 'years'], ['Quarters', 'quarters'], ['Months', 'months'], ['Weeks', 'weeks'], ['Days', 'days'], ['Hours', 'hours'], ['Minutes', 'minutes'], ['Seconds', 'seconds'], ['Milliseconds', 'milliseconds']) },
    { displayName: 'Format', name: 'format', type: 'options', default: 'yyyy-MM-dd', displayOptions: show('action', 'format'), options: o(['MM/DD/YYYY', 'MM/dd/yyyy'], ['YYYY/MM/DD', 'yyyy/MM/dd'], ['MMMM DD YYYY', 'MMMM dd yyyy'], ['MM-DD-YYYY', 'MM-dd-yyyy'], ['YYYY-MM-DD', 'yyyy-MM-dd'], ['Custom Format', 'custom']) },
    { displayName: 'Custom Format', name: 'customFormat', type: 'string', default: '', placeholder: 'yyyy-MM-dd', displayOptions: showAll({ action: ['format'], format: ['custom'] }) },
    { displayName: 'Part', name: 'part', type: 'options', default: 'month', displayOptions: show('action', 'extractDate'), options: o(['Year', 'year'], ['Month', 'month'], ['Week', 'week'], ['Day', 'day'], ['Hour', 'hour'], ['Minute', 'minute'], ['Second', 'second']) },
    { displayName: 'Start Date', name: 'startDate', type: 'string', default: '', displayOptions: show('action', 'getTimeBetweenDates') },
    { displayName: 'End Date', name: 'endDate', type: 'string', default: '', displayOptions: show('action', 'getTimeBetweenDates') },
    { displayName: 'Units', name: 'units', type: 'multiOptions', default: ['day'], displayOptions: show('action', 'getTimeBetweenDates'), options: o(['Year', 'year'], ['Month', 'month'], ['Week', 'week'], ['Day', 'day'], ['Hour', 'hour'], ['Minute', 'minute'], ['Second', 'second']) },
    { displayName: 'Mode', name: 'mode', type: 'options', default: 'roundDown', displayOptions: show('action', 'roundDate'), options: o(['Round Down', 'roundDown'], ['Round Up', 'roundUp']) },
    { displayName: 'To Nearest', name: 'toNearest', type: 'options', default: 'month', displayOptions: show('action', 'roundDate'), options: o(['Year', 'year'], ['Month', 'month'], ['Week', 'week'], ['Day', 'day'], ['Hour', 'hour'], ['Minute', 'minute']) },
    { displayName: 'Output Field Name', name: 'outputFieldNameGeneric', type: 'string', default: 'data', displayOptions: { hide: { action: ['getCurrentDate'] } } },
  ],
  [B + 'crypto']: [
    { displayName: 'Action', name: 'action', type: 'options', default: 'hash', options: o(['Hash', 'hash', 'Hash a text or file in a specified format'], ['Hmac', 'hmac', 'Hmac a text or file in a specified format'], ['Generate', 'generate', 'Generate random string']) },
    { displayName: 'Type', name: 'type', type: 'options', default: 'SHA256', displayOptions: show('action', 'hash', 'hmac'), options: o(['MD5', 'MD5'], ['SHA256', 'SHA256'], ['SHA384', 'SHA384'], ['SHA512', 'SHA512']) },
    { displayName: 'Value', name: 'value', type: 'string', default: '', displayOptions: show('action', 'hash', 'hmac'), description: 'The value that should be hashed' },
    { displayName: 'Secret', name: 'secret', type: 'string', default: '', displayOptions: show('action', 'hmac'), typeOptions: { password: true } },
    { displayName: 'Property Name', name: 'dataPropertyName', type: 'string', default: 'data', description: 'Name of the property to which to write the data' },
    { displayName: 'Encoding', name: 'encoding', type: 'options', default: 'hex', displayOptions: show('action', 'hash', 'hmac'), options: o(['BASE64', 'base64'], ['HEX', 'hex']) },
    { displayName: 'Encoding', name: 'encodingGenerate', type: 'options', default: 'uuid', displayOptions: show('action', 'generate'), options: o(['ASCII', 'ascii'], ['BASE64', 'base64'], ['HEX', 'hex'], ['UUID', 'uuid']) },
    { displayName: 'Length', name: 'stringLength', type: 'number', default: 32, displayOptions: showAll({ action: ['generate'], encodingGenerate: ['ascii', 'base64', 'hex'] }) },
  ],
  [B + 'code']: [
    { displayName: 'Mode', name: 'mode', type: 'options', default: 'runOnceForAllItems', noDataExpression: true, options: o(['Run Once for All Items', 'runOnceForAllItems', 'Run this code only once, no matter how many input items there are'], ['Run Once for Each Item', 'runOnceForEachItem', 'Run this code as many times as there are input items']) },
    { displayName: 'Language', name: 'language', type: 'options', default: 'javaScript', noDataExpression: true, options: o(['JavaScript', 'javaScript']) },
    { displayName: 'JavaScript', name: 'jsCode', type: 'string', default: '', typeOptions: { editor: 'code', rows: 12 }, description: 'JavaScript code to execute' },
  ],
  [B + 'httpRequest']: [
    { displayName: 'Method', name: 'method', type: 'options', default: 'GET', noDataExpression: true, options: o(['DELETE', 'DELETE'], ['GET', 'GET'], ['HEAD', 'HEAD'], ['OPTIONS', 'OPTIONS'], ['PATCH', 'PATCH'], ['POST', 'POST'], ['PUT', 'PUT']) },
    { displayName: 'URL', name: 'url', type: 'string', default: '', required: true, placeholder: 'http://example.com/index.html', description: 'The URL to make the request to' },
    { displayName: 'Authentication', name: 'authentication', type: 'options', default: 'none', noDataExpression: true, options: o(['None', 'none'], ['Generic Credential Type', 'genericCredentialType']) },
    { displayName: 'Generic Auth Type', name: 'genericAuthType', type: 'options', default: 'httpHeaderAuth', noDataExpression: true, displayOptions: show('authentication', 'genericCredentialType'), options: o(['Header Auth', 'httpHeaderAuth'], ['Basic Auth', 'httpBasicAuth'], ['Bearer Auth', 'httpBearerAuth'], ['Query Auth', 'httpQueryAuth']) },
    { displayName: 'Send Query Parameters', name: 'sendQuery', type: 'boolean', default: false, noDataExpression: true },
    { displayName: 'Specify Query Parameters', name: 'specifyQuery', type: 'options', default: 'keypair', displayOptions: show('sendQuery', true), options: o(['Using Fields Below', 'keypair'], ['Using JSON', 'json']) },
    { displayName: 'Query Parameters', name: 'queryParameters', type: 'fixedCollection', default: { parameters: [{ name: '', value: '' }] }, placeholder: 'Add Parameter', typeOptions: { multipleValues: true }, displayOptions: showAll({ sendQuery: [true], specifyQuery: ['keypair'] }), options: [{ name: 'parameters', displayName: 'Parameter', values: [{ displayName: 'Name', name: 'name', type: 'string', default: '' }, { displayName: 'Value', name: 'value', type: 'string', default: '' }] }] },
    { displayName: 'JSON', name: 'jsonQuery', type: 'json', default: '', displayOptions: showAll({ sendQuery: [true], specifyQuery: ['json'] }) },
    { displayName: 'Send Headers', name: 'sendHeaders', type: 'boolean', default: false, noDataExpression: true },
    { displayName: 'Specify Headers', name: 'specifyHeaders', type: 'options', default: 'keypair', displayOptions: show('sendHeaders', true), options: o(['Using Fields Below', 'keypair'], ['Using JSON', 'json']) },
    { displayName: 'Header Parameters', name: 'headerParameters', type: 'fixedCollection', default: { parameters: [{ name: '', value: '' }] }, placeholder: 'Add Parameter', typeOptions: { multipleValues: true }, displayOptions: showAll({ sendHeaders: [true], specifyHeaders: ['keypair'] }), options: [{ name: 'parameters', displayName: 'Parameter', values: [{ displayName: 'Name', name: 'name', type: 'string', default: '' }, { displayName: 'Value', name: 'value', type: 'string', default: '' }] }] },
    { displayName: 'JSON', name: 'jsonHeaders', type: 'json', default: '', displayOptions: showAll({ sendHeaders: [true], specifyHeaders: ['json'] }) },
    { displayName: 'Send Body', name: 'sendBody', type: 'boolean', default: false, noDataExpression: true },
    { displayName: 'Body Content Type', name: 'contentType', type: 'options', default: 'json', displayOptions: show('sendBody', true), options: o(['Form Urlencoded', 'form-urlencoded'], ['JSON', 'json'], ['Raw', 'raw']) },
    { displayName: 'Specify Body', name: 'specifyBody', type: 'options', default: 'keypair', displayOptions: showAll({ sendBody: [true], contentType: ['json', 'form-urlencoded'] }), options: o(['Using Fields Below', 'keypair'], ['Using JSON', 'json']) },
    { displayName: 'Body Parameters', name: 'bodyParameters', type: 'fixedCollection', default: { parameters: [{ name: '', value: '' }] }, placeholder: 'Add Parameter', typeOptions: { multipleValues: true }, displayOptions: showAll({ sendBody: [true], specifyBody: ['keypair'] }), options: [{ name: 'parameters', displayName: 'Parameter', values: [{ displayName: 'Name', name: 'name', type: 'string', default: '' }, { displayName: 'Value', name: 'value', type: 'string', default: '' }] }] },
    { displayName: 'JSON', name: 'jsonBody', type: 'json', default: '', displayOptions: showAll({ sendBody: [true], contentType: ['json'], specifyBody: ['json'] }) },
    { displayName: 'Content Type', name: 'rawContentType', type: 'string', default: '', placeholder: 'text/html', displayOptions: showAll({ sendBody: [true], contentType: ['raw'] }) },
    { displayName: 'Body', name: 'body', type: 'string', default: '', typeOptions: { rows: 4 }, displayOptions: showAll({ sendBody: [true], contentType: ['raw'] }) },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Response Format', name: 'responseFormat', type: 'options', default: 'autodetect', options: o(['Autodetect', 'autodetect'], ['JSON', 'json'], ['Text', 'text']) },
      { displayName: 'Put Output in Field', name: 'outputPropertyName', type: 'string', default: 'data', displayOptions: show('responseFormat', 'text') },
      { displayName: 'Include Response Headers and Status', name: 'fullResponse', type: 'boolean', default: false },
      { displayName: 'Never Error', name: 'neverError', type: 'boolean', default: false, description: 'Whether to succeeds also when status code is not 2xx' },
      { displayName: 'Follow Redirects', name: 'followRedirects', type: 'boolean', default: true },
      { displayName: 'Timeout', name: 'timeout', type: 'number', default: 10000, description: 'Time in ms to wait for the server to send response headers before aborting the request' },
      { displayName: 'Ignore SSL Issues (Insecure)', name: 'allowUnauthorizedCerts', type: 'boolean', default: false },
    ] },
  ],
  [B + 'respondToWebhook']: [
    { displayName: 'Respond With', name: 'respondWith', type: 'options', default: 'firstIncomingItem', options: o(['All Incoming Items', 'allIncomingItems'], ['First Incoming Item', 'firstIncomingItem'], ['JSON', 'json'], ['No Data', 'noData'], ['Text', 'text']) },
    { displayName: 'Response Body', name: 'responseBody', type: 'json', default: '{\n  "myField": "value"\n}', typeOptions: { rows: 4 }, displayOptions: show('respondWith', 'json') },
    { displayName: 'Response Body', name: 'responseBodyText', type: 'string', default: '', typeOptions: { rows: 4 }, displayOptions: show('respondWith', 'text') },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [
      { displayName: 'Response Code', name: 'responseCode', type: 'number', default: 200, typeOptions: { minValue: 100, maxValue: 599 } },
      { displayName: 'Response Headers', name: 'responseHeaders', type: 'fixedCollection', default: {}, placeholder: 'Add Response Header', typeOptions: { multipleValues: true }, options: [{ name: 'entries', displayName: 'Entries', values: [{ displayName: 'Name', name: 'name', type: 'string', default: '' }, { displayName: 'Value', name: 'value', type: 'string', default: '' }] }] },
    ] },
  ],
  [B + 'executeWorkflow']: [
    { displayName: 'Source', name: 'source', type: 'options', default: 'database', options: o(['Database', 'database', 'Load the workflow from the database by ID']) },
    { displayName: 'Workflow ID', name: 'workflowId', type: 'string', default: '', required: true, displayOptions: show('source', 'database') },
    { displayName: 'Mode', name: 'mode', type: 'options', default: 'once', options: o(['Run once with all items', 'once'], ['Run once for each item', 'each']) },
    { displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add option', options: [{ displayName: 'Wait For Sub-Workflow Completion', name: 'waitForSubWorkflow', type: 'boolean', default: true }] },
  ],
  [B + 'noOp']: [],
  [B + 'stopAndError']: [
    { displayName: 'Error Type', name: 'errorType', type: 'options', default: 'errorMessage', options: o(['Error Message', 'errorMessage'], ['Error Object', 'errorObject']) },
    { displayName: 'Error Message', name: 'errorMessage', type: 'string', default: '', placeholder: 'An error occurred!', displayOptions: show('errorType', 'errorMessage') },
    { displayName: 'Error Object', name: 'errorObject', type: 'json', default: '', placeholder: '{ "code": "404", "description": "The resource could not be fetched" }', displayOptions: show('errorType', 'errorObject') },
  ],
};

/** Parametrenin üst düzey varsayılanı (derin kopya). */
export function defaultFor(type: string, name: string, _version?: number): unknown {
  const d = PROPERTIES[type]?.find((p) => p.name === name)?.default;
  return d === undefined ? undefined : JSON.parse(JSON.stringify(d));
}

/** displayOptions kuralı (show/hide) mevcut parametre değerlerine göre sağlanıyor mu. "/" ile başlayan anahtar üst düzey parametreyi gösterir. */
export function isVisible(def: PropDef, params: Record<string, unknown>, root: Record<string, unknown> = params): boolean {
  const get = (k: string) => (k.startsWith('/') ? root[k.slice(1)] : params[k]);
  const match = (rule: Record<string, unknown[]>) => Object.entries(rule).every(([k, vals]) => vals.some((v) => get(k) === v));
  const d = def.displayOptions;
  if (d?.show && !match(d.show)) return false;
  if (d?.hide && match(d.hide)) return false;
  return true;
}
