from django.db import models

from Lobby.models import Game, Tournament

################### Register Tournament objects when MAIN to specific app


class FCMMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "FCM"
        verbose_name = "FCM Main Tournament"
        verbose_name_plural = "FCM Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="FCM", tournamentCategory="Main")


class TGZMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "TGZ"
        verbose_name = "TGZ Main Tournament"
        verbose_name_plural = "TGZ Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="TGZ", tournamentCategory="Main")


class HLCMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "HLC"
        verbose_name = "HLC Mini Tournament"
        verbose_name_plural = "HLC Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="HLC", tournamentCategory="Mini")


class HLCMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "HLC"
        verbose_name = "HLC Main Tournament"
        verbose_name_plural = "HLC Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="HLC", tournamentCategory="Main")


class BUSMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "BUS"
        verbose_name = "BUS Mini Tournament"
        verbose_name_plural = "BUS Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="BUS", tournamentCategory="Mini")


class BUSMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "BUS"
        verbose_name = "BUS Main Tournament"
        verbose_name_plural = "BUS Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="BUS", tournamentCategory="Main")


class AQYMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "AQY"
        verbose_name = "AQY Mini Tournament"
        verbose_name_plural = "AQY Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="AQY", tournamentCategory="Mini")


class AQYMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "AQY"
        verbose_name = "AQY Main Tournament"
        verbose_name_plural = "AQY Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="AQY", tournamentCategory="Main")


class INDMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "IND"
        verbose_name = "IND Mini Tournament"
        verbose_name_plural = "IND Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="IND", tournamentCategory="Mini")


class INDMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "IND"
        verbose_name = "IND Main Tournament"
        verbose_name_plural = "IND Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="IND", tournamentCategory="Main")


class RNBMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "RNB"
        verbose_name = "RNB Mini Tournament"
        verbose_name_plural = "RNB Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="RNB", tournamentCategory="Mini")


class RNBMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "RNB"
        verbose_name = "RNB Main Tournament"
        verbose_name_plural = "RNB Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="RNB", tournamentCategory="Main")


class CNSMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "CNS"
        verbose_name = "CNS Mini Tournament"
        verbose_name_plural = "CNS Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="CNS", tournamentCategory="Mini")


class CNSMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "CNS"
        verbose_name = "CNS Main Tournament"
        verbose_name_plural = "CNS Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="CNS", tournamentCategory="Main")


class WEBMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "WEB"
        verbose_name = "WEB Mini Tournament"
        verbose_name_plural = "WEB Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="WEB", tournamentCategory="Mini")


class WEBMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "WEB"
        verbose_name = "WEB Main Tournament"
        verbose_name_plural = "WEB Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="WEB", tournamentCategory="Main")


class NTRMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "NTR"
        verbose_name = "NTR Mini Tournament"
        verbose_name_plural = "NTR Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="NTR", tournamentCategory="Mini")


class KFWMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "KFW"
        verbose_name = "KFW Mini Tournament"
        verbose_name_plural = "KFW Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="KFW", tournamentCategory="Mini")


class KFWMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "KFW"
        verbose_name = "KFW Main Tournament"
        verbose_name_plural = "KFW Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="KFW", tournamentCategory="Main")


class URRMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "URR"
        verbose_name = "URR Mini Tournament"
        verbose_name_plural = "URR Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="URR", tournamentCategory="Mini")


class ROWMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "ROW"
        verbose_name = "ROW Mini Tournament"
        verbose_name_plural = "ROW Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="ROW", tournamentCategory="Mini")


class LBRMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "LBR"
        verbose_name = "LBR Mini Tournament"
        verbose_name_plural = "LBR Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="LBR", tournamentCategory="Mini")


################### Register Tournament objects when MINI to specific app


class FCMMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "FCM"
        verbose_name = "FCM Mini Tournament"
        verbose_name_plural = "FCM Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="FCM", tournamentCategory="Mini")


class TGZMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "TGZ"
        verbose_name = "TGZ Mini Tournament"
        verbose_name_plural = "TGZ Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="TGZ", tournamentCategory="Mini")


################### Register game objects to specific app


# FCM
class FCMgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "FCM"
        verbose_name = "FCM_Game"
        verbose_name_plural = "FCM_Games"


# HLC
class HLCgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "HLC"
        verbose_name = "HLC_Game"
        verbose_name_plural = "HLC_Games"


# Bus
class BUSgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "BUS"
        verbose_name = "BUS_Game"
        verbose_name_plural = "BUS_Games"


# TGZ
class TGZgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "TGZ"
        verbose_name = "TGZ_Game"
        verbose_name_plural = "TGZ_Games"


# CNS
class CNSgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "CNS"
        verbose_name = "CNS_Game"
        verbose_name_plural = "CNS_Games"


# AQY
class AQYgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "AQY"
        verbose_name = "AQY_Game"
        verbose_name_plural = "AQY_Games"


# IND
class INDgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "IND"
        verbose_name = "IND_Game"
        verbose_name_plural = "IND_Games"


# KFW
class KFWgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "KFW"
        verbose_name = "KFW_Game"
        verbose_name_plural = "KFW_Games"


# WEB
class WEBgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "WEB"
        verbose_name = "WEB_Game"
        verbose_name_plural = "WEB_Games"


# RNB
class RNBgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "RNB"
        verbose_name = "RNB_Game"
        verbose_name_plural = "RNB_Games"


# URR
class URRgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "URR"
        verbose_name = "URR_Game"
        verbose_name_plural = "URR_Games"


# DDL
class DDLgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "DDL"
        verbose_name = "DDL_Game"
        verbose_name_plural = "DDL_Games"


# ROW
class ROWgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "ROW"
        verbose_name = "ROW_Game"
        verbose_name_plural = "ROW_Games"


# UND
class UNDgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "UND"
        verbose_name = "UND_Game"
        verbose_name_plural = "UND_Games"


# PPF
class PPFgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "PPF"
        verbose_name = "PPF_Game"
        verbose_name_plural = "PPF_Games"


# JCS
class JCSgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "JCS"
        verbose_name = "JCS_Game"
        verbose_name_plural = "JCS_Games"


# LBR
class LBRgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "LBR"
        verbose_name = "LBR_Game"
        verbose_name_plural = "LBR_Games"


# NTR
class NTRgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "NTR"
        verbose_name = "NTR_Game"
        verbose_name_plural = "NTR_Games"


# HEX
class HEXgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "HEX"
        verbose_name = "HEX_Game"
        verbose_name_plural = "HEX_Games"


class HEXMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "HEX"
        verbose_name = "HEX Main Tournament"
        verbose_name_plural = "HEX Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="HEX", tournamentCategory="Main")


class HEXMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "HEX"
        verbose_name = "HEX Mini Tournament"
        verbose_name_plural = "HEX Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="HEX", tournamentCategory="Mini")


# BSL
class BSLgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "BSL"
        verbose_name = "BSL_Game"
        verbose_name_plural = "BSL_Games"


class BSLMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "BSL"
        verbose_name = "BSL Main Tournament"
        verbose_name_plural = "BSL Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="BSL", tournamentCategory="Main")


class BSLMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "BSL"
        verbose_name = "BSL Mini Tournament"
        verbose_name_plural = "BSL Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="BSL", tournamentCategory="Mini")


# EST
class ESTgame(Game):
    class Meta(Game.Meta):
        proxy = True
        app_label = "EST"
        verbose_name = "EST_Game"
        verbose_name_plural = "EST_Games"


class ESTMainTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "EST"
        verbose_name = "EST Main Tournament"
        verbose_name_plural = "EST Main Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="EST", tournamentCategory="Main")


class ESTMiniTournament(Tournament):
    class Meta:
        proxy = True
        app_label = "EST"
        verbose_name = "EST Mini Tournament"
        verbose_name_plural = "EST Mini Tournaments"

    def get_queryset(self, request):
        return super().get_queryset(request).filter(gameCode="EST", tournamentCategory="Mini")


################### Games that need attention


class NoCurrentPlayerGameManager(models.Manager):
    def get_queryset(self):
        # ACTIVE games are in progress, so at least one seat must be current.
        return super().get_queryset().filter(gameStatus="ACTIVE").exclude(players__is_current=True)


class NoCurrentPlayerGame(Game):
    objects = NoCurrentPlayerGameManager()

    class Meta:
        proxy = True
        app_label = "Lobby"
        verbose_name = "Game with no current player"
        verbose_name_plural = "Games with no current player"
