// نقطة الدخول: node server.js   (الكود نفسه في مجلد server/)
'use strict';
const { start } = require('./server/app');
const { normalizeUrl, cleanServers, normText, seasonOfTitle, epNoOfTitle, episodeTitle, extractUrls } = require('./server/util');
const { toPanel, fromPanel } = require('./server/panel');
const { buildSql } = require('./server/sitedb');

if (require.main === module) start();
module.exports = { normalizeUrl, cleanServers, toPanel, fromPanel, buildSql, normText, seasonOfTitle, epNoOfTitle, episodeTitle, extractUrls };
