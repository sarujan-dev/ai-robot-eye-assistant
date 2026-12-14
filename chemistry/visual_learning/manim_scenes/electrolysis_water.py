"""Approved scene: electrolysis of water (steps as in templates.ELECTROLYSIS_WATER). Text only, no LaTeX.

Layout: battery at the top (short thick plate = negative, joined to the cathode on the left), beaker with water
below, two electrodes. Gas volumes are shown as two collecting tubes beside the beaker (2 : 1)."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from manim import (  # noqa: E402
    BLUE_E, DOWN, GREY_B, LEFT, RIGHT, UP, WHITE, YELLOW, Circle, Create, Dot, FadeIn, FadeOut, Line, MoveAlongPath,
    Rectangle, Text, VGroup, VMobject, Write, linear,
)

from _steps import StepScene  # noqa: E402

CATHODE_X, ANODE_X = -1.6, 1.6
WATER_TOP = -0.4


def path(*points):
    return VMobject().set_points_as_corners([[x, y, 0] for x, y in points])


class ElectrolysisOfWater(StepScene):
    def construct(self):
        self.step("apparatus")
        beaker = VGroup(Line([-3, 0.3, 0], [-3, -2.8, 0]), Line([-3, -2.8, 0], [3, -2.8, 0]), Line([3, -2.8, 0], [3, 0.3, 0])).set_color(GREY_B)
        water = Rectangle(width=5.9, height=2.35, fill_color=BLUE_E, fill_opacity=0.55, stroke_width=0).move_to([0, -1.6, 0])
        cathode = Rectangle(width=0.22, height=2.6, fill_color=GREY_B, fill_opacity=1, stroke_width=0).move_to([CATHODE_X, -1.1, 0])
        anode = Rectangle(width=0.22, height=2.6, fill_color=GREY_B, fill_opacity=1, stroke_width=0).move_to([ANODE_X, -1.1, 0])
        neg = Rectangle(width=0.14, height=0.45, fill_color=WHITE, fill_opacity=1, stroke_width=0).move_to([-0.15, 2.5, 0])
        pos = Rectangle(width=0.05, height=0.9, fill_color=WHITE, fill_opacity=1, stroke_width=0).move_to([0.15, 2.5, 0])
        signs = VGroup(Text("−", font_size=30).move_to([-0.45, 3.05, 0]), Text("+", font_size=30).move_to([0.45, 3.05, 0]))
        w_left = path((-0.22, 2.5), (CATHODE_X, 2.5), (CATHODE_X, 0.2))
        w_right = path((ANODE_X, 0.2), (ANODE_X, 2.5), (0.18, 2.5))
        labels = VGroup(Text("Cathode (−)", font_size=24).move_to([CATHODE_X, -3.2, 0]), Text("Anode (+)", font_size=24).move_to([ANODE_X, -3.2, 0]))
        note = VGroup(Text("water +", font_size=18, color=GREY_B), Text("a little electrolyte", font_size=18, color=GREY_B)).arrange(DOWN, buff=0.08).move_to([0, -2.3, 0])
        self.play(Create(beaker), FadeIn(water), FadeIn(cathode, anode, neg, pos, signs), Create(w_left), Create(w_right), Write(labels), FadeIn(note), run_time=2.5)
        self.wait(1)

        self.step("power_on")
        self.play(w_left.animate.set_color(YELLOW), w_right.animate.set_color(YELLOW), run_time=0.6)
        flow = Text("electrons flow from − to the cathode", font_size=22).move_to([0, 3.55, 0])
        self.play(FadeIn(flow), run_time=0.5)
        for _ in range(2):
            e1, e2 = Dot(color=YELLOW, radius=0.07), Dot(color=YELLOW, radius=0.07)
            self.play(MoveAlongPath(e1, w_left.copy()), MoveAlongPath(e2, w_right.copy()), run_time=1.1, rate_func=linear)
            self.remove(e1, e2)
        self.wait(0.3)

        def bubbles(x, n, seed):
            return VGroup(*[Circle(radius=0.05 + 0.025 * ((i + seed) % 3), color=WHITE, stroke_width=2).move_to([x + 0.18 * (((i + seed) % 3) - 1), -2.3 + 0.12 * i, 0]) for i in range(n)])

        def rise(group, label):
            self.play(FadeIn(group), FadeIn(label), run_time=0.6)
            self.play(group.animate.shift(UP * (WATER_TOP + 2.0)).set_opacity(0), run_time=1.6, rate_func=linear)
            self.remove(group)

        self.step("cathode")
        h2 = Text("H₂", font_size=32).move_to([CATHODE_X - 0.75, -1.3, 0])
        rise(bubbles(CATHODE_X, 10, 0), h2)
        rise(bubbles(CATHODE_X, 10, 1), VGroup())

        self.step("anode")
        o2 = Text("O₂", font_size=32).move_to([ANODE_X + 0.75, -1.3, 0])
        rise(VGroup(bubbles(ANODE_X, 5, 2), bubbles(CATHODE_X, 10, 2)), o2)
        rise(VGroup(bubbles(ANODE_X, 5, 0), bubbles(CATHODE_X, 10, 1)), VGroup())

        self.step("ratio")
        tube_h = VGroup(Rectangle(width=0.6, height=2.4, color=GREY_B), Rectangle(width=0.56, height=1.6, fill_color=WHITE, fill_opacity=0.35, stroke_width=0)).move_to([4.6, -1.1, 0])
        tube_h[1].align_to(tube_h[0], UP).shift(DOWN * 0.02)
        tube_o = VGroup(Rectangle(width=0.6, height=2.4, color=GREY_B), Rectangle(width=0.56, height=0.8, fill_color=WHITE, fill_opacity=0.35, stroke_width=0)).move_to([5.8, -1.1, 0])
        tube_o[1].align_to(tube_o[0], UP).shift(DOWN * 0.02)
        tl = VGroup(Text("H₂", font_size=26).next_to(tube_h, DOWN, buff=0.15), Text("O₂", font_size=26).next_to(tube_o, DOWN, buff=0.15))
        title = Text("gas collected", font_size=22).move_to([5.2, 0.5, 0])
        self.play(Create(tube_h[0]), Create(tube_o[0]), FadeIn(tl), FadeIn(title), run_time=1)
        self.play(FadeIn(tube_h[1], shift=DOWN * 0.3), FadeIn(tube_o[1], shift=DOWN * 0.3), run_time=1.2)
        self.play(Write(Text("2 volumes : 1 volume", font_size=22).move_to([5.2, -3.2, 0])), run_time=1)
        self.wait(0.8)

        self.step("equation")
        self.play(FadeOut(flow), run_time=0.3)
        self.play(Write(Text("2H₂O → 2H₂ + O₂", font_size=40).move_to([0, 3.55, 0])), run_time=1.5)
        self.wait(1.5)
