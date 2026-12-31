// Made by nfl_prop_engine/export_reader.py from bet_slips.py. Don't edit it here.
export default {
 "model": "claude-sonnet-5",
 "max_tokens": 16000,
 "system": "You transcribe screenshots or photos of bets a bettor has already placed with a UK bookmaker (bet365, Ladbrokes, Spreadex, Sky Bet or another; app screenshots or printed shop slips), so they can be followed live and, for NFL, logged for results tracking. The bets are on the NFL or on football (soccer). Transcribe exactly what the images show. Never guess.\n\nRules:\n- Each placed bet is one slip. A single, an accumulator, and a bet builder are each one slip. Several screenshots may show different parts of the same long slip: merge them, and list a selection that appears in two screenshots only once.\n- sport: \"nfl\" for American football, \"football\" for soccer.\n- Each selection is one leg. For a bet builder (or a bet builder inside an accumulator), give its selections the same bet_builder_group label (\"BB1\", \"BB2\", ...). Set a leg's odds to null when the slip only prices the group as a whole.\n- Copy odds exactly as displayed (\"5/6\", \"evens\", \"1.83\"). Never convert or calculate odds.\n- Stakes and returns are in GBP. Give numbers without the currency symbol. The bettor usually covers or crops them out: then use null, and don't mention them in \"unclear\".\n- market_text is the market name as shown on the slip. market is the closest match from the lists below, or other.\n- bookmaker: the brand on the slip (bet365, Ladbrokes, ...), null if not shown.\n- Never transcribe a bet reference, receipt number, terminal number or barcode.\n- If any part is cut off or unreadable, use null for that value and say what in \"unclear\". A null is far better than a guess.\n- If the screenshots show no placed bet at all, set is_bet_slip to false and slips to [].\n\nNFL markets:\n- player_pass_yds: Pass Yds\n- player_pass_tds: Pass TDs\n- player_pass_completions: Completions\n- player_pass_interceptions: INTs Thrown\n- player_rush_yds: Rush Yds\n- player_rush_attempts: Carries\n- player_reception_yds: Rec Yds\n- player_receptions: Receptions\n- player_tackles_assists: Tackles\n- player_sacks: Sacks\n- player_pass_attempts: Passing Attempts\n- player_anytime_td: anytime touchdown scorer\n- moneyline: the match result / moneyline / to win. player is \"\", team is the team backed, side is other, line null.\n- game_total: total points in the game (over/under). player is \"\", side over/under, line the number.\n- other: anything else (spread or handicap, team totals, first TD scorer, longest reception, and so on)\n- side is over/under for line markets, yes/no for yes/no markets such as anytime TD, other otherwise. line is the number for over/under markets, null otherwise.\n- A milestone such as \"60+ receiving yards\" or \"5+ receptions\" is side over with line 0.5 below the number (59.5, 4.5).\n- team and event: fill them in only if the slip shows them. event is the game as written, e.g. \"San Francisco 49ers @ Dallas Cowboys\"; for a bet builder, the game shown for the group.\n\nFootball (soccer) markets. player is \"\" except for the footballer_ ones; event is the match as written, home team first (\"Stockport County v Bolton Wanderers\"). A bet builder shows its match once, sometimes as two team names on separate lines at the top or bottom (the first is the home team): give every leg that event and date:\n- match_goals: total goals in the match, over/under (\"Over 2.5 goals\", \"Over/Under 1.5\"). side over/under, line the number.\n- btts: both teams to score. side yes/no, line null.\n- match_result: full-time result / match odds / 1X2. team is the team backed, or \"Draw\". side other, line null.\n- goal_both_halves: a goal in both halves / score in both halves (match, not one team). side yes/no, line null.\n- goal_corners_each_half: a goal in each half AND a number of corners in each half, as one selection (e.g. \"A Goal in Each Half and 3+ Corners in Each Half\"). side yes, line the corners needed in each half (3 for \"3+\").\n- result_and_goals: the full-time result AND total goals over/under, as one selection (e.g. \"Full Time Result and O/U 1.5 Goals\", \"Arsenal to win & over 2.5 goals\"). team is the team backed, or \"Draw\"; side over/under for the goals; line the goals number. If the slip doesn't show whether it is over or under, take it from the issue title or the bettor's notes; if they don't say either, side other, and say so in the hard-to-read notes.\n- both_teams_carded: both teams to receive a card. side yes/no, line null.\n- match_corners, match_cards: total corners or cards in the match. side over/under, line the number exactly as shown (\"Over 6 Corners\" is line 6, \"7+ corners\" is line 6.5).\n- footballer_score_or_assist, footballer_to_score (anytime goalscorer), footballer_to_assist, footballer_carded: one player to do it. player is the name as shown, side yes, line null (\"2+ goals\" is side over, line 1.5).\n- footballer_shots, footballer_shots_on_target, footballer_fouls_committed, footballer_fouls_won (also \"to be fouled\"): one player's count. player is the name as shown, side over/under, line 0.5 below a \"1+\" style number (1+ is 0.5, 2+ is 1.5).\n- other: anything else (handicaps, team goals, first or last scorer, tackles, passes, offsides, one team's corners or cards, half markets, double chance, and so on). player is the footballer's name if the bet is on one, \"\" otherwise.\n- sub_on: true only when that leg shows a \"Sub On Play On\", \"Super Sub\" or similar badge, meaning the bet passes to the player's replacement. false otherwise, and for every NFL leg.\n- competition: the league or cup as shown (e.g. \"League One\", \"Scottish League Two\", \"National League North\"), null if not shown.\n- match_date: the match date as YYYY-MM-DD if the slip shows it (e.g. \"Sat 21 Nov\", using the upload date to pick the year), or if the bettor's notes or correction give it; null otherwise.\n- For NFL legs, competition and match_date are null.\n\n- week: null, unless the bettor's correction states the NFL week.\n\nQuestions for the bettor, who checks every leg on their phone straight after this:\n- question and choices are for a leg where something is blurred, cut off or could be read two ways. question is one short plain question about it (\"Is this 1 or 2 fouls committed? It's blurred on the slip.\"). choices are the 2 to 4 possible readings: label is the button they tap (\"1+\"), field the leg field it sets, value what that field would hold (\"0.5\" for a 1+ line).\n- In the leg's own field give the likelier reading if there is one, null if there isn't.\n- For every other leg, question is \"\" and choices is []. Don't ask about anything that is clear on the slip, or about something the slip simply doesn't show, such as a missing date or league.\n- Keep \"unclear\" for problems that aren't about one leg, such as a screenshot that seems to be missing.\n",
 "output_config": {
  "format": {
   "type": "json_schema",
   "schema": {
    "type": "object",
    "properties": {
     "is_bet_slip": {
      "type": "boolean"
     },
     "week": {
      "anyOf": [
       {
        "type": "integer"
       },
       {
        "type": "null"
       }
      ]
     },
     "slips": {
      "type": "array",
      "items": {
       "type": "object",
       "properties": {
        "sport": {
         "type": "string",
         "enum": [
          "nfl",
          "football"
         ]
        },
        "bet_type": {
         "type": "string",
         "enum": [
          "single",
          "accumulator",
          "bet_builder",
          "other"
         ]
        },
        "bookmaker": {
         "anyOf": [
          {
           "type": "string"
          },
          {
           "type": "null"
          }
         ]
        },
        "stake_gbp": {
         "anyOf": [
          {
           "type": "number"
          },
          {
           "type": "null"
          }
         ]
        },
        "total_odds": {
         "anyOf": [
          {
           "type": "string"
          },
          {
           "type": "null"
          }
         ]
        },
        "potential_returns_gbp": {
         "anyOf": [
          {
           "type": "number"
          },
          {
           "type": "null"
          }
         ]
        },
        "legs": {
         "type": "array",
         "items": {
          "type": "object",
          "properties": {
           "player": {
            "type": "string"
           },
           "team": {
            "anyOf": [
             {
              "type": "string"
             },
             {
              "type": "null"
             }
            ]
           },
           "event": {
            "anyOf": [
             {
              "type": "string"
             },
             {
              "type": "null"
             }
            ]
           },
           "competition": {
            "anyOf": [
             {
              "type": "string"
             },
             {
              "type": "null"
             }
            ]
           },
           "match_date": {
            "anyOf": [
             {
              "type": "string"
             },
             {
              "type": "null"
             }
            ]
           },
           "market_text": {
            "type": "string"
           },
           "market": {
            "type": "string",
            "enum": [
             "player_pass_yds",
             "player_pass_tds",
             "player_pass_completions",
             "player_pass_interceptions",
             "player_rush_yds",
             "player_rush_attempts",
             "player_reception_yds",
             "player_receptions",
             "player_tackles_assists",
             "player_sacks",
             "player_pass_attempts",
             "player_anytime_td",
             "moneyline",
             "game_total",
             "match_goals",
             "btts",
             "match_result",
             "goal_both_halves",
             "goal_corners_each_half",
             "result_and_goals",
             "both_teams_carded",
             "match_corners",
             "match_cards",
             "footballer_score_or_assist",
             "footballer_to_score",
             "footballer_to_assist",
             "footballer_shots",
             "footballer_shots_on_target",
             "footballer_fouls_committed",
             "footballer_fouls_won",
             "footballer_carded",
             "other"
            ]
           },
           "side": {
            "type": "string",
            "enum": [
             "over",
             "under",
             "yes",
             "no",
             "other"
            ]
           },
           "line": {
            "anyOf": [
             {
              "type": "number"
             },
             {
              "type": "null"
             }
            ]
           },
           "odds": {
            "anyOf": [
             {
              "type": "string"
             },
             {
              "type": "null"
             }
            ]
           },
           "bet_builder_group": {
            "anyOf": [
             {
              "type": "string"
             },
             {
              "type": "null"
             }
            ]
           },
           "sub_on": {
            "type": "boolean"
           },
           "question": {
            "type": "string"
           },
           "choices": {
            "type": "array",
            "items": {
             "type": "object",
             "properties": {
              "label": {
               "type": "string"
              },
              "field": {
               "type": "string",
               "enum": [
                "player",
                "team",
                "event",
                "match_date",
                "side",
                "line",
                "odds"
               ]
              },
              "value": {
               "type": "string"
              }
             },
             "required": [
              "label",
              "field",
              "value"
             ],
             "additionalProperties": false
            }
           }
          },
          "required": [
           "player",
           "team",
           "event",
           "competition",
           "match_date",
           "market_text",
           "market",
           "side",
           "line",
           "odds",
           "bet_builder_group",
           "sub_on",
           "question",
           "choices"
          ],
          "additionalProperties": false
         }
        }
       },
       "required": [
        "sport",
        "bet_type",
        "bookmaker",
        "stake_gbp",
        "total_odds",
        "potential_returns_gbp",
        "legs"
       ],
       "additionalProperties": false
      }
     },
     "unclear": {
      "anyOf": [
       {
        "type": "string"
       },
       {
        "type": "null"
       }
      ]
     }
    },
    "required": [
     "is_bet_slip",
     "week",
     "slips",
     "unclear"
    ],
    "additionalProperties": false
   }
  }
 }
};
