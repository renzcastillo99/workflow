from cardlib.validate import validate_row


def row(**kw):
    base = {"name": "A B", "company": "C", "email": "", "mobile": "", "phone": "", "fax": "",
            "website": "", "address": "", "title": "", "qr": ""}
    base.update(kw)
    return base


def test_clean_row_has_no_issues():
    assert validate_row(row(email="a@b.com", mobile="+63 917 123 4567", phone="(02) 8123-4567",
                            website="www.b.com")) == []


def test_email_without_at_is_flagged():
    assert any("no '@'" in i for i in validate_row(row(email="maria.acme.com")))


def test_phone_with_letters_is_flagged_but_extensions_are_not():
    assert any("letters" in i for i in validate_row(row(phone="O917 123 4567")))
    assert validate_row(row(phone="02 8123 4567 ext. 123")) == []
    assert validate_row(row(phone="02 8123 4567 x45")) == []


def test_unreadable_char_and_digit_counts():
    assert any("unreadable" in i for i in validate_row(row(mobile="+63 917 123 456?")))
    assert any("too few" in i for i in validate_row(row(fax="123")))
    assert any("too many" in i for i in validate_row(row(mobile="1" * 20)))


def test_multiple_values_are_checked_individually():
    issues = validate_row(row(email="ok@x.com | broken.example.com"))
    assert len(issues) == 1 and "broken.example.com" in issues[0]


def test_empty_and_partial_rows():
    assert any("No text" in i for i in validate_row(row(name="", company="")))
    assert any("Neither Name nor Company" in i for i in validate_row(row(name="", company="", email="a@b.com")))
    # a QR-only card is not 'empty'
    assert validate_row(row(name="", company="", qr="https://x.example")) == []


def test_cjk_name_and_phone_with_cjk_label_flagged():
    assert validate_row(row(name="王小明", company="星辰科技有限公司", mobile="+86 138 0013 8000")) == []
    assert any("letters" in i for i in validate_row(row(mobile="手机 138 0013 8000")))
