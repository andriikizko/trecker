from maxheight import parse_maxheight


def test_metric():
    assert parse_maxheight("3.5") == 3.5
    assert parse_maxheight("3,8") == 3.8
    assert parse_maxheight("4 m") == 4.0
    assert parse_maxheight("3.9m") == 3.9


def test_imperial():
    assert parse_maxheight("12'6\"") == 3.81
    assert parse_maxheight("13 ft") == 3.96
    assert parse_maxheight("14'") == 4.27


def test_unknown():
    for v in [None, "", "default", "none", "below_default", "physical", "abc"]:
        assert parse_maxheight(v) is None


def test_out_of_range():
    assert parse_maxheight("350") is None
    assert parse_maxheight("0.5") is None


def test_multiple_takes_min():
    assert parse_maxheight("4.0;3.6") == 3.6
