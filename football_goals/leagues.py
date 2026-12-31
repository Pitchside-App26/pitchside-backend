"""The eleven leagues the report covers, and where each one's data comes from."""
from dataclasses import dataclass


@dataclass(frozen=True)
class League:
    key: str            # short id used in files and the history log
    name: str           # shown in the report
    teams: int          # expected number of clubs this season
    fd_code: str | None = None     # football-data.co.uk division code
    espn_slug: str | None = None   # ESPN league slug (fixture status + published table)
    odds_key: str | None = None    # The Odds API sport key, if it prices this league
    regional: str | None = None    # "north"/"south" for the National League regional divisions
    bbc_slug: str | None = None    # BBC Sport league page, used only for its published table
    livescore_stage: str | None = None  # LiveScore stage, a second results source for grading

    @property
    def max_meetings(self) -> int:
        """Times the same home-v-away pairing can occur in a season: once in
        England; twice in Scotland (4-round leagues, and the Premiership split)."""
        return 2 if self.key.startswith("SCO") else 1


LEAGUES = [
    League("ENG1", "Premier League", 20, "E0", "eng.1", "soccer_epl"),
    League("ENG2", "Championship", 24, "E1", "eng.2", "soccer_efl_champ"),
    League("ENG3", "League One", 24, "E2", "eng.3", "soccer_england_league1"),
    League("ENG4", "League Two", 24, "E3", "eng.4", "soccer_england_league2"),
    League("ENG5", "National League", 24, "EC", "eng.5"),
    League("ENG6N", "National League North", 24, regional="north", bbc_slug="national-league-north"),
    League("ENG6S", "National League South", 24, regional="south", bbc_slug="national-league-south"),
    League("SCO1", "Scottish Premiership", 12, "SC0", "sco.1", "soccer_spl"),
    League("SCO2", "Scottish Championship", 10, "SC1", "sco.2"),
    League("SCO3", "Scottish League One", 10, "SC2", bbc_slug="scottish-league-one", livescore_stage="sco3"),
    League("SCO4", "Scottish League Two", 10, "SC3", bbc_slug="scottish-league-two", livescore_stage="sco4"),
]

# Only for the app's Build tab (europe.py): none of these are in the report,
# its accumulators or its track record.
EUROPE = [
    League("GER1", "Bundesliga", 18, "D1", "ger.1"),
    League("ESP1", "La Liga", 20, "SP1", "esp.1"),
    League("ITA1", "Serie A", 20, "I1", "ita.1"),
    League("FRA1", "Ligue 1", 18, "F1", "fra.1"),
    League("NED1", "Eredivisie", 18, "N1", "ned.1"),
    League("POR1", "Primeira Liga", 18, "P1", "por.1"),
    League("BEL1", "Belgian Pro League", 18, "B1", "bel.1"),
    League("TUR1", "Turkish Super Lig", 18, "T1", "tur.1"),
    League("GRE1", "Greek Super League", 14, "G1", "gre.1"),
    League("GER2", "Bundesliga 2", 18, "D2", "ger.2"),
    League("ESP2", "La Liga 2", 22, "SP2", "esp.2"),
    League("ITA2", "Serie B", 20, "I2", "ita.2"),
    League("FRA2", "Ligue 2", 18, "F2", "fra.2"),
]

# Cups, for the app's Build tab too (cups.py). No clubs' form: they come from different leagues.
CUPS = [
    League("FAC", "FA Cup", 0, espn_slug="eng.fa"),
    League("EFLC", "EFL Cup", 0, espn_slug="eng.league_cup"),
    League("SCOC", "Scottish Cup", 0, espn_slug="sco.tennents"),
    League("UCL", "Champions League", 0, espn_slug="uefa.champions"),
    League("UEL", "Europa League", 0, espn_slug="uefa.europa"),
    League("UECL", "Conference League", 0, espn_slug="uefa.europa.conf"),
]

BY_KEY = {lg.key: lg for lg in LEAGUES}
BY_FD = {lg.fd_code: lg for lg in LEAGUES if lg.fd_code}
