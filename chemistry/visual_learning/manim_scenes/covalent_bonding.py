"""Approved scene: covalent bonding in water (steps as in templates.COVALENT; dot-and-cross). Text only."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from manim import BLUE, DOWN, GREY_B, LEFT, RIGHT, UP, WHITE, YELLOW, Circle, Create, DashedVMobject, FadeIn, FadeOut, Line, Text, VGroup, Write  # noqa: E402

from _steps import StepScene  # noqa: E402


def atom(symbol, shell_r):
    return VGroup(DashedVMobject(Circle(radius=shell_r, color=BLUE)), Circle(radius=0.35, color=WHITE, fill_color=GREY_B, fill_opacity=0.6), Text(symbol, font_size=30))


class CovalentBonding(StepScene):
    def construct(self):
        self.step("atoms")
        o = atom("O", 0.9)
        h1 = atom("H", 0.7).shift(LEFT * 4 + DOWN * 1.2)
        h2 = atom("H", 0.7).shift(RIGHT * 4 + DOWN * 1.2)
        o_e = VGroup(*[Circle(radius=0.06, color=YELLOW, fill_opacity=1).move_to(o.get_center() + 0.9 * d) for d in (UP + LEFT * 0.15, UP + RIGHT * 0.15, LEFT * 0.7 + DOWN * 0.7, RIGHT * 0.7 + DOWN * 0.7, LEFT + UP * 0.15, RIGHT + UP * 0.15)])
        self.play(FadeIn(o), FadeIn(h1), FadeIn(h2), FadeIn(o_e), run_time=2)
        self.add(Text("dots: oxygen's electrons   crosses: hydrogen's", font_size=20).to_edge(UP))
        self.wait(1)

        self.step("approach")
        self.play(h1.animate.move_to(LEFT * 1.25 + DOWN * 0.9), h2.animate.move_to(RIGHT * 1.25 + DOWN * 0.9), run_time=2)
        self.wait(0.5)

        self.step("share")
        x1 = Text("×", font_size=26, color=WHITE).move_to(LEFT * 0.62 + DOWN * 0.55)
        x2 = Text("×", font_size=26, color=WHITE).move_to(RIGHT * 0.62 + DOWN * 0.55)
        self.play(FadeIn(x1), FadeIn(x2), run_time=1.5)
        self.wait(1)

        self.step("bonds")
        b1 = Line(o.get_center(), LEFT * 1.25 + DOWN * 0.9, stroke_width=6)
        b2 = Line(o.get_center(), RIGHT * 1.25 + DOWN * 0.9, stroke_width=6)
        self.play(Create(b1), Create(b2), FadeOut(x1), FadeOut(x2), run_time=1.5)
        self.wait(1)

        self.step("molecule")
        self.play(Write(Text("H₂O: water", font_size=40).shift(DOWN * 2.6)), run_time=1.5)
        self.play(FadeIn(Text("every atom has a full outer shell", font_size=24).shift(DOWN * 3.3)), run_time=1)
        self.wait(1.5)
