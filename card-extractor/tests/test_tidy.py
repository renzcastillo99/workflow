from cardlib.tidy import looks_mobile, tidy_fields
from cardlib.validate import validate_row

BASE = {"name": "", "title": "", "company": "", "address": "", "email": "", "mobile": "", "phone": "",
        "fax": "", "website": "", "notes": ""}


def tidy(**kw):
    return tidy_fields({**BASE, **kw})


def test_wrapped_lines_in_name_title_company_become_one_line():
    t = tidy(company="Far Eastern\nElectronic Toll Collection Co., Ltd.",
             title="Executive Vice President/\nGeneral Manager for Construction",
             name="Maria\r\nSantos")
    assert t["company"] == "Far Eastern Electronic Toll Collection Co., Ltd."
    assert t["title"] == "Executive Vice President/ General Manager for Construction"
    assert t["name"] == "Maria Santos"


def test_a_new_line_in_a_list_field_is_another_value():
    t = tidy(email="a@x.com\nb@x.com", phone="(632) 436-5103\n433-4049", website="www.a.com\nwww.b.com")
    assert t["email"] == "a@x.com | b@x.com"
    assert t["phone"] == "(632) 436-5103 | 433-4049" and t["website"] == "www.a.com | www.b.com"


def test_address_label_is_removed_but_lines_are_kept():
    assert tidy(address="Add: 25 Liu xian 3rd Road, Bao\nAn, Shenzhen, China")["address"] == \
        "25 Liu xian 3rd Road, Bao\nAn, Shenzhen, China"
    assert tidy(address="Address : Unit 5\n\n Makati City ")["address"] == "Unit 5\nMakati City"
    assert tidy(address="Addr. 12 Rizal St")["address"] == "12 Rizal St"
    # only a label, never the start of a real street name
    assert tidy(address="Addis Ababa Road 5\nAddison Ave")["address"] == "Addis Ababa Road 5\nAddison Ave"
    # office labels carry meaning and stay
    assert tidy(address="HEAD OFFICE:\nENZO Building")["address"].startswith("HEAD OFFICE:")


def test_mobile_numbers_printed_as_phone_move_to_mobile():
    t = tidy(phone="+632 8866 7653 | +63 920 9238247")
    assert t["phone"] == "+632 8866 7653" and t["mobile"] == "+63 920 9238247"
    t = tidy(phone="0917 5039583", mobile="0928 5501453")
    assert t["mobile"] == "0928 5501453 | 0917 5039583" and t["phone"] == ""
    t = tidy(phone="0917 5039583", mobile="0917 5039583")             # already there: not duplicated
    assert t["mobile"] == "0917 5039583" and t["phone"] == ""


def test_landlines_and_foreign_numbers_stay_in_phone():
    for number in ("+632 908 3470", "(632) 813-8580", "(02) 8123-4567", "02-7710-6666", "+60 (0)3 77267542",
                   "+86 21 3158 8679", "+49 (0) 316 69 90-388", "(632) 910-2727 local 200", "DL: (632) 888-3776"):
        assert tidy(phone=number)["phone"] == number and tidy(phone=number)["mobile"] == "", number


def test_looks_mobile():
    for number in ("+63 917 145 2695", "+63917 576 3814", "0922-8144336", "(0917) 846-0095", "+63 (0)917 123 4567",
                   "0987-19-5780", "+886-975-25-5069"):
        assert looks_mobile(number), number
    for number in ("+632 8866 7653", "02-7710-6666", "12345", "", "+60 (0)12 3035108"):
        assert not looks_mobile(number), number


def test_tidy_is_idempotent_keeps_other_fields_and_exact_characters():
    src = {**BASE, "name": "王小明", "company": "星辰科技\n有限公司", "phone": "02-7710-6666分機5222 | 0987-19-5780",
           "notes": "EXTRA: WeChat fk_astra", "email": "a@b.com"}
    once = tidy_fields(src)
    assert once["name"] == "王小明" and once["company"] == "星辰科技 有限公司"
    assert once["phone"] == "02-7710-6666分機5222" and once["mobile"] == "0987-19-5780"
    assert once["notes"] == "EXTRA: WeChat fk_astra" and once["email"] == "a@b.com"
    assert tidy_fields(once) == once and src["company"] == "星辰科技\n有限公司"      # input is not modified


def test_tidied_real_card_values_raise_no_review_flags():
    row = {**tidy(phone="(632) 436-5103, 433-4049 loc. 330 | 0922-8160631", fax="(632) 433-3555, 435-1805"),
           "name": "Dante D. Marmol", "company": "ADTEL", "qr": ""}
    assert validate_row(row) == []


def test_two_emails_printed_with_a_slash_are_split_so_they_are_not_flagged():
    t = tidy(email="ecpalisoc@yahoo.com/mfburac@dmcinet.com")
    assert t["email"] == "ecpalisoc@yahoo.com | mfburac@dmcinet.com"
    row = {**t, "name": "Edilberto C. Palisoc", "company": "D.M.CONSUNJI, INC.", "qr": ""}
    assert validate_row(row) == []
    assert tidy(email="a@x.com, b@y.com; c@z.org")["email"] == "a@x.com | b@y.com | c@z.org"
    assert tidy(email="a@x.com b@y.com")["email"] == "a@x.com | b@y.com"
    assert tidy(email="a@x.com | b@y.com")["email"] == "a@x.com | b@y.com"       # already fine


def test_a_broken_email_is_left_exactly_as_printed():
    for printed in ("rtcasas@adtelinc.com ph", "bosamviewyahoo.com.ph", "a@x.com | bosamviewyahoo.com.ph",
                    "heike@toll4europe.eu"):
        assert tidy(email=printed)["email"] == printed
    assert any("space" in i for i in validate_row({**BASE, "name": "A", "email": "rtcasas@adtelinc.com ph"}))


def test_company_name_at_the_start_of_the_address_moves_to_company():
    one_line = tidy(company="SMC INFRASTRUCTURE",
                    address="San Miguel Holdings Corp., 20/F San Miguel Properties Centre, 7 St. Francis Street, Mandaluyong City")
    assert one_line["company"] == "SMC INFRASTRUCTURE | San Miguel Holdings Corp."
    assert one_line["address"] == "20/F San Miguel Properties Centre, 7 St. Francis Street, Mandaluyong City"
    own_line = tidy(company="SMC INFRASTRUCTURE", address="San Miguel Holdings Corp.\n20/F Properties Centre\nMandaluyong")
    assert own_line["company"] == "SMC INFRASTRUCTURE | San Miguel Holdings Corp."
    assert own_line["address"] == "20/F Properties Centre\nMandaluyong"
    # already the company: dropped from the address, not duplicated
    dup = tidy(company="EEI CORPORATION", address="EEI CORPORATION\n12 MANGGAHAN ST.")
    assert dup["company"] == "EEI CORPORATION" and dup["address"] == "12 MANGGAHAN ST."
    assert tidy(address="Gigaset GmbH, 20 Main St")["company"] == "Gigaset GmbH"


def test_real_addresses_are_never_touched():
    for addr in ("SOL Building 112 Amorsolo Street,\nLegaspi Village, 1229 Makati City",      # digits
                 "Ayala Tower One, Ayala Avenue, Makati City",                               # no company ending
                 "2F Benpres Building, Exchange Road",
                 "Makati Co.",                                                               # would leave no address
                 "Unit 5, ABC Corp., Makati City"):                                          # company not first
        t = tidy(company="X", address=addr)
        assert t["address"] == addr and t["company"] == "X", addr
