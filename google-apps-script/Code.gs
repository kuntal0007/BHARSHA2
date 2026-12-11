/**
 * Google Apps Script Backend Bridge for Citizen Information Search Portal
 *
 * Setup:
 * 1. Open your Google Spreadsheet -> Extensions -> Apps Script.
 * 2. Paste this code into Code.gs and save.
 * 3. (Recommended) In Project Settings -> Script Properties, add:
 *      Key: APPS_SCRIPT_SECRET
 *      Value: <a-strong-random-passphrase>
 * 4. Click Deploy -> New deployment -> Web app:
 *      - Execute as: Me
 *      - Who has access: Anyone
 * 5. Copy the Web App URL into Vercel Environment Variables:
 *      GOOGLE_APPS_SCRIPT_URL=<your-web-app-url>
 *      APPS_SCRIPT_SECRET=<same-secret-value>
 */

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};
    var configuredSecret = PropertiesService.getScriptProperties().getProperty('APPS_SCRIPT_SECRET');

    if (configuredSecret && params.token !== configuredSecret) {
      return jsonResponse({ ok: false, error: 'UNAUTHORIZED' });
    }

    var sheet = getTargetSheet_();
    var values = sheet.getDataRange().getDisplayValues();

    return jsonResponse({
      ok: true,
      values: values
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: 'SERVER_ERROR'
    });
  }
}

function getTargetSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetName = PropertiesService.getScriptProperties().getProperty('SHEET_TAB_NAME');
  if (sheetName) {
    var namedSheet = ss.getSheetByName(sheetName);
    if (namedSheet) return namedSheet;
  }
  return ss.getSheets()[0];
}

function jsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
