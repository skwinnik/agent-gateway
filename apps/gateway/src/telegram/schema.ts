// Executed inside the gateway's existing migration transaction.
export const telegramSchema = `
CREATE TABLE IF NOT EXISTS telegramBots(
 botId TEXT PRIMARY KEY, account TEXT NOT NULL UNIQUE, data TEXT NOT NULL,
 secret TEXT NOT NULL, generation INTEGER NOT NULL, offset INTEGER,
 lastUpdate INTEGER, policyVersion INTEGER NOT NULL DEFAULT 3, activations TEXT NOT NULL DEFAULT '{}'
) STRICT;
CREATE TABLE IF NOT EXISTS telegramManagers(
 botId TEXT PRIMARY KEY REFERENCES telegramBots ON DELETE CASCADE,
 enabled INTEGER NOT NULL, diagnostic TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS telegramManagedBots(
 botId TEXT PRIMARY KEY REFERENCES telegramBots ON DELETE CASCADE,
 managerBotId TEXT NOT NULL REFERENCES telegramBots ON DELETE CASCADE,
 reportedUserId TEXT NOT NULL, userChanged INTEGER NOT NULL DEFAULT 0,
 CHECK(botId != managerBotId)
) STRICT;
CREATE TABLE IF NOT EXISTS telegramManagedRequests(
 requestId TEXT PRIMARY KEY, botId TEXT NOT NULL REFERENCES telegramBots ON DELETE CASCADE,
 revision INTEGER NOT NULL, name TEXT NOT NULL, username TEXT NOT NULL COLLATE NOCASE,
 expires INTEGER NOT NULL, state TEXT NOT NULL, candidate TEXT, registeredBotId TEXT
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS live_managed_username ON telegramManagedRequests(botId,username)
 WHERE state IN ('waiting','matched');
CREATE TABLE IF NOT EXISTS telegramRotations(
 botId TEXT PRIMARY KEY REFERENCES telegramBots ON DELETE CASCADE,
 operationId TEXT UNIQUE NOT NULL, revision INTEGER NOT NULL,
 managerBotId TEXT NOT NULL, managerRevision INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS telegramUsers(
 userId TEXT PRIMARY KEY, name TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS telegramGroups(
 chatId TEXT PRIMARY KEY, name TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS telegramTopics(
 chatId TEXT NOT NULL REFERENCES telegramGroups, topicId TEXT NOT NULL, name TEXT,
 PRIMARY KEY(chatId,topicId)
) STRICT;
CREATE TABLE IF NOT EXISTS telegramDirectoryDiscoveries(
 id TEXT PRIMARY KEY, botId TEXT NOT NULL, revision INTEGER NOT NULL, kind TEXT NOT NULL,
 digest TEXT UNIQUE, expires INTEGER NOT NULL, candidate TEXT, state TEXT NOT NULL, chatId TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS directory_by_bot ON telegramDirectoryDiscoveries(botId,state,expires);
CREATE TABLE IF NOT EXISTS telegramDiscoveries(
 id TEXT PRIMARY KEY, botId TEXT NOT NULL, revision INTEGER NOT NULL, kind TEXT NOT NULL,
 digest TEXT UNIQUE, expires INTEGER NOT NULL, candidate TEXT, state TEXT NOT NULL, agentId TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS telegramRoutes(
 conversationId TEXT PRIMARY KEY REFERENCES conversations, botId TEXT NOT NULL,
 username TEXT NOT NULL, chatId TEXT NOT NULL, topicId TEXT NOT NULL, agentId TEXT NOT NULL,
 revision INTEGER NOT NULL, retired TEXT, paused INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS active_location ON telegramRoutes(botId,chatId,topicId) WHERE retired IS NULL;
CREATE TABLE IF NOT EXISTS telegramReceipts(
 botId TEXT NOT NULL, updateId INTEGER NOT NULL, requestId TEXT, PRIMARY KEY(botId,updateId)
) STRICT;
CREATE TABLE IF NOT EXISTS telegramInputs(
 position INTEGER PRIMARY KEY, requestId TEXT NOT NULL UNIQUE, conversationId TEXT NOT NULL REFERENCES telegramRoutes,
 incoming TEXT NOT NULL, disposition TEXT NOT NULL, originalTurn TEXT, turnId TEXT, messageId TEXT, reaction TEXT, dispatched INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX IF NOT EXISTS telegram_inputs ON telegramInputs(conversationId,position);
CREATE TABLE IF NOT EXISTS telegramDecisions(
 id TEXT PRIMARY KEY, conversationId TEXT NOT NULL REFERENCES telegramRoutes, turnId TEXT NOT NULL,
 expires INTEGER NOT NULL, state TEXT NOT NULL, source TEXT, actor TEXT, choice TEXT, revision INTEGER, announced INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS telegramHandles(
 handle TEXT PRIMARY KEY, decisionId TEXT NOT NULL REFERENCES telegramDecisions,
 deliveryId TEXT NOT NULL, actor TEXT, choice TEXT, expires INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS telegramDelivery(
 position INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, botId TEXT NOT NULL, conversationId TEXT,
 chatId TEXT NOT NULL, topicId TEXT NOT NULL, senderId TEXT NOT NULL, requestId TEXT,
 kind TEXT NOT NULL, body TEXT NOT NULL, state TEXT NOT NULL, messageId TEXT, diagnostic TEXT,
 retryAt INTEGER, decisionId TEXT, agentId TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS telegramSteering(
 turnId TEXT PRIMARY KEY REFERENCES turns, supported INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS telegramLive(
 turnId TEXT PRIMARY KEY REFERENCES turns, currentBlock TEXT, blocked INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS telegramBlocks(
 id TEXT PRIMARY KEY, turnId TEXT NOT NULL REFERENCES telegramLive, kind TEXT NOT NULL,
 messageId TEXT, tail INTEGER NOT NULL DEFAULT 0, whitespace TEXT NOT NULL DEFAULT '',
 UNIQUE(turnId,messageId)
) STRICT;
CREATE TABLE IF NOT EXISTS telegramToolLines(
 turnId TEXT NOT NULL REFERENCES telegramLive, toolCallId TEXT NOT NULL,
 block TEXT NOT NULL REFERENCES telegramBlocks, line INTEGER NOT NULL,
 PRIMARY KEY(turnId,toolCallId), UNIQUE(block,line)
) STRICT;
CREATE TABLE IF NOT EXISTS telegramParts(
 id TEXT PRIMARY KEY REFERENCES telegramDelivery(id), block TEXT NOT NULL REFERENCES telegramBlocks,
 revision INTEGER NOT NULL DEFAULT 1, sending INTEGER, confirmed TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS telegram_parts_block ON telegramParts(block);
CREATE INDEX IF NOT EXISTS telegram_pending ON telegramDelivery(botId,position) WHERE state='pending';
`;
