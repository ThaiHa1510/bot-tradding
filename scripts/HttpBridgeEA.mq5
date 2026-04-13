//+------------------------------------------------------------------+
//|                    HttpBridgeEA.mq5 (Production Ready Basic)     |
//+------------------------------------------------------------------+
#property strict

#include <Trade/Trade.mqh>
CTrade trade;

// ===== CONFIG =====
input string BASE_URL = "http://localhost:3000";
input int POLL_INTERVAL_SEC = 1;

// ===== STATE =====
datetime lastPoll = 0;
string g_lastStatus = "INIT";
string g_lastAction = "-";
string g_lastCommand = "-";
string g_lastResult = "-";
string g_lastHttpPostUrl = "-";
string g_lastHttpPostBody = "-";
string g_lastHttpPostResp = "-";
int g_totalPoll = 0;
int g_totalError = 0;

double NormalizeLot(string symbol, double lot)
{
   double minLot = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN);
   double maxLot = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MAX);
   double step = SymbolInfoDouble(symbol, SYMBOL_VOLUME_STEP);

   if(step <= 0.0) step = 0.01;
   if(minLot <= 0.0) minLot = step;
   if(maxLot <= 0.0) maxLot = 100.0;

   if(lot < minLot) lot = minLot;
   if(lot > maxLot) lot = maxLot;

   lot = MathFloor(lot / step) * step;
   int volDigits = (int)MathRound(-MathLog10(step));
   if(volDigits < 0) volDigits = 0;
   return NormalizeDouble(lot, volDigits);
}

void UpdatePanel()
{
   string text = "HTTP Bridge EA\n";
   text += "URL: " + BASE_URL + "\n";
   text += "Status: " + g_lastStatus + "\n";
   text += "Action: " + g_lastAction + "\n";
   text += "Result: " + g_lastResult + "\n";
   text += "POST URL: " + g_lastHttpPostUrl + "\n";
   text += "POST RESP: " + g_lastHttpPostResp + "\n";
   text += "TotalPoll: " + IntegerToString(g_totalPoll) + " | Errors: " + IntegerToString(g_totalError) + "\n";
   text += "LastCmd: " + g_lastCommand;
   Comment(text);
}

// ===== HTTP GET =====
string HttpGet(string url)
{
   char result[];
   char data[]; // empty body
   string headers = "";
   int timeout = 5000;

   int res = WebRequest("GET", url, headers, timeout, data, result, headers);

   if(res < 200 || res >= 300)
   {
      Print("GET failed: ", res);
      g_lastStatus = "HTTP_GET_FAIL";
      g_lastResult = "code=" + IntegerToString(res);
      g_totalError++;
      UpdatePanel();
      return "";
   }

    g_lastStatus = "HTTP_GET_OK";
   return CharArrayToString(result);
}

// ===== HTTP POST =====
bool HttpPost(string url, string body)
{
   g_lastHttpPostUrl = url;
   g_lastHttpPostBody = body;

   char data[];
   int bodyLen = StringLen(body);
   ArrayResize(data, bodyLen);
   if(bodyLen > 0)
      StringToCharArray(body, data, 0, bodyLen, CP_UTF8);

   char result[];
   string headers = "Content-Type: application/json\r\n";
   int timeout = 5000;

   int res = WebRequest("POST", url, headers, timeout, data, result, headers);
   string respText = CharArrayToString(result);
   g_lastHttpPostResp = "code=" + IntegerToString(res) + " body=" + respText;

   if(res < 200 || res >= 300)
   {
      Print("POST failed: code=", res, " url=", url, " body=", body, " resp=", respText, " err=", GetLastError());
      g_lastStatus = "HTTP_POST_FAIL";
      g_lastResult = "code=" + IntegerToString(res);
      g_totalError++;
      UpdatePanel();
      return false;
   }

   g_lastStatus = "HTTP_POST_OK";
   return true;
}

string JsonEscape(string s)
{
   StringReplace(s, "\\", "\\\\");
   StringReplace(s, "\"", "\\\"");
   StringReplace(s, "\r", "\\r");
   StringReplace(s, "\n", "\\n");
   StringReplace(s, "\t", "\\t");
   return s;
}

// ===== CALLBACK =====
void SendExecution(string id, string status, string msg="")
{
   g_lastResult = status + (StringLen(msg) > 0 ? (":" + msg) : "");
   g_lastStatus = "SEND_EXECUTION";
   UpdatePanel();

   string safeId = JsonEscape(id);
   string safeStatus = JsonEscape(status);
   string safeMsg = JsonEscape(msg);

   string body = "{";
   body += "\"id\":\"" + safeId + "\",";
   body += "\"status\":\"" + safeStatus + "\",";
   body += "\"message\":\"" + safeMsg + "\"";
   body += "}";

   HttpPost(BASE_URL + "/execution", body);
}

// ===== OPEN =====
void HandleOpen(string id, string side, string symbol, double lot, double sl=0.0, double tp=0.0)
{
   bool result = false;

   lot = NormalizeLot(symbol, lot);

   if(side == "BUY")
      result = trade.Buy(lot, symbol, 0.0, sl, tp);
   else if(side == "SELL")
      result = trade.Sell(lot, symbol, 0.0, sl, tp);

   if(result)
      SendExecution(id, "FILLED");
   else
      SendExecution(
         id,
         "FAILED",
         "OPEN_FAIL retcode=" + IntegerToString((int)trade.ResultRetcode()) +
         " desc=" + trade.ResultRetcodeDescription() +
         " side=" + side +
         " symbol=" + symbol +
         " lot=" + DoubleToString(lot, 2)
      );
}

// ===== CLOSE =====
void HandleClose(string id, ulong ticket)
{
   if(trade.PositionClose(ticket))
      SendExecution(id, "CLOSED");
   else
      SendExecution(id, "FAILED", "CLOSE_FAIL");
}

// ===== MODIFY =====
void HandleModify(string id, ulong ticket, double sl, double tp)
{
   if(trade.PositionModify(ticket, sl, tp))
      SendExecution(id, "MODIFIED");
   else
      SendExecution(id, "FAILED", "MODIFY_FAIL");
}

// ===== SIMPLE PARSER (demo) =====
// ⚠️ production nên dùng JSON parser thật
string GetValue(string src, string key)
{
   string token = "\"" + key + "\"";
   int pos = StringFind(src, token);
   if(pos < 0) return "";

   int start = StringFind(src, ":", pos) + 1;
   int end = StringFind(src, ",", start);

   if(end < 0)
      end = StringFind(src, "}", start);

   return StringSubstr(src, start, end - start);
}

string NormalizeJsonValue(string v)
{
   StringTrimLeft(v);
   StringTrimRight(v);

   int len = StringLen(v);
   if(len >= 2 && StringGetCharacter(v, 0) == '"' && StringGetCharacter(v, len - 1) == '"')
      v = StringSubstr(v, 1, len - 2);

   StringTrimLeft(v);
   StringTrimRight(v);
   return v;
}

// ===== EXECUTION =====
void ExecuteCommand(string cmd)
{
   Print("CMD: ", cmd);
   g_lastCommand = cmd;
   g_lastStatus = "CMD_RECEIVED";
   UpdatePanel();

   string id = NormalizeJsonValue(GetValue(cmd, "id"));
   if(id == "") id = "cmd-unknown";

   string action = NormalizeJsonValue(GetValue(cmd, "action"));
   g_lastAction = action;

   // No pending command from server. This is expected idle state.
   if(action == "" || action == "NONE" || action == "null")
   {
      g_lastStatus = "NO_COMMAND";
      g_lastResult = "idle";
      UpdatePanel();
      return;
   }

   string side = NormalizeJsonValue(GetValue(cmd, "side"));
   if(side == "") side = "BUY";

   string symbol = NormalizeJsonValue(GetValue(cmd, "symbol"));
   if(symbol == "") symbol = _Symbol;

   string lotRaw = NormalizeJsonValue(GetValue(cmd, "lot"));
   double lot = StringToDouble(lotRaw);
   if(lot <= 0) lot = 0.1;

   string slRaw = NormalizeJsonValue(GetValue(cmd, "sl"));
   string tpRaw = NormalizeJsonValue(GetValue(cmd, "tp"));
   double sl = StringToDouble(slRaw);
   double tp = StringToDouble(tpRaw);

   if(StringFind(action, "OPEN") >= 0)
   {
      g_lastStatus = "EXEC_OPEN";
      UpdatePanel();
      HandleOpen(id, side, symbol, lot, sl, tp);
   }

   else if(StringFind(action, "CLOSE") >= 0)
   {
      g_lastStatus = "EXEC_CLOSE";
      UpdatePanel();
      if(PositionSelect(symbol))
      {
         ulong ticket = PositionGetInteger(POSITION_TICKET);
         HandleClose(id, ticket);
      }
      else
         SendExecution(id, "FAILED", "CLOSE_FAIL position_not_found symbol=" + symbol);
   }

   else if(StringFind(action, "MODIFY") >= 0)
   {
      g_lastStatus = "EXEC_MODIFY";
      UpdatePanel();
      if(PositionSelect(symbol))
      {
         ulong ticket = PositionGetInteger(POSITION_TICKET);
         HandleModify(id, ticket, sl, tp);
      }
      else
         SendExecution(id, "FAILED", "MODIFY_FAIL position_not_found symbol=" + symbol);
   }
   else
   {
      g_lastStatus = "CMD_UNKNOWN";
      g_lastResult = "action_not_supported";
      UpdatePanel();
   }
}

// ===== MAIN LOOP =====
void OnTick()
{
   if((TimeCurrent() - lastPoll) < POLL_INTERVAL_SEC)
   {
      UpdatePanel();
      return;
   }

   lastPoll = TimeCurrent();
   g_totalPoll++;
   g_lastStatus = "POLLING";
   UpdatePanel();

   string response = HttpGet(BASE_URL + "/commands");

   if(response == "")
   {
      g_lastStatus = "NO_RESPONSE";
      UpdatePanel();
      return;
   }

   ExecuteCommand(response);
   UpdatePanel();
}
