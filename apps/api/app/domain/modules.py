from enum import StrEnum


# The modules a person can have turned on.
class AppModule(StrEnum):
    MONEY = "money"
    DAY = "day"


# The modules nobody can turn off.
REQUIRED_MODULES = frozenset({AppModule.MONEY})

# The modules only an admin may turn on, until they are ready for everyone.
ADMIN_ONLY_MODULES = frozenset({AppModule.DAY})

# What a person who never chose has: the only thing the app has ever been.
DEFAULT_MODULES = (AppModule.MONEY,)


# Reads a stored list of modules: names this version does not know and repeats are dropped, and a list
# with nothing left (or no list at all) reads as the default, so nobody ends up with an empty app.
def modules_or_default(value: object) -> list[AppModule]:
    stored = value if isinstance(value, list) else []
    known = [module for module in AppModule if module in stored]
    return known or list(DEFAULT_MODULES)
