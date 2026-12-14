"""Approved scene: acid–base titration (steps as in templates.TITRATION; HCl and phenolphthalein shown).
Text only, no LaTeX. Apparatus on the left, ion close-up and results on the right, so nothing overlaps."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from manim import (  # noqa: E402
    BLUE_B, BLUE_D, DOWN, GREY_B, LEFT, PINK, RED, RIGHT, UP, WHITE, Circle, Create, FadeIn, FadeOut, Line, Polygon,
    Rectangle, Text, VGroup, Write,
)

from _steps import StepScene  # noqa: E402

BX = -3.0  # burette and flask column


class AcidBaseTitration(StepScene):
    def construct(self):
        self.step("setup")
        burette = Rectangle(width=0.4, height=4.0, color=GREY_B).move_to([BX, 1.6, 0])
        alkali = Rectangle(width=0.36, height=3.8, fill_color=BLUE_B, fill_opacity=0.6, stroke_width=0).move_to([BX, 1.5, 0])
        ticks = VGroup(*[Line([BX - 0.2, 3.4 - 0.35 * i, 0], [BX - 0.05, 3.4 - 0.35 * i, 0], stroke_width=2, color=GREY_B) for i in range(10)])
        tip = Line([BX, -0.4, 0], [BX, -0.75, 0], color=GREY_B)
        flask = Polygon([BX - 0.25, -1.0, 0], [BX - 0.25, -1.5, 0], [BX - 1.3, -3.0, 0], [BX + 1.3, -3.0, 0], [BX + 0.25, -1.5, 0], [BX + 0.25, -1.0, 0], color=GREY_B)
        liquid = Polygon([BX - 0.9, -2.45, 0], [BX - 1.28, -2.98, 0], [BX + 1.28, -2.98, 0], [BX + 0.9, -2.45, 0], fill_color=WHITE, fill_opacity=0.12, stroke_width=0)
        flask_label = Text("flask: HCl(aq) + phenolphthalein", font_size=22).next_to(flask, RIGHT, buff=0.4).shift(UP * 0.5)
        labels = VGroup(Text("burette: NaOH(aq)", font_size=22).next_to(burette, RIGHT, buff=0.3).shift(UP * 1.4), flask_label)
        colour = Text("colourless", font_size=20, color=GREY_B).next_to(flask_label, DOWN, buff=0.15, aligned_edge=LEFT)
        self.play(Create(burette), FadeIn(alkali, ticks, tip), Create(flask), FadeIn(liquid), Write(labels), FadeIn(colour), run_time=2.5)
        self.wait(1)

        self.step("add_base")
        for _ in range(3):
            drop = Circle(radius=0.07, fill_color=BLUE_B, fill_opacity=1, stroke_width=0).move_to([BX, -0.8, 0])
            self.play(FadeIn(drop), run_time=0.15)
            self.play(drop.animate.move_to([BX, -2.4, 0]), run_time=0.45)
            self.remove(drop)
        self.play(alkali.animate.stretch_to_fit_height(2.8).align_to(burette, DOWN).shift(UP * 0.02), run_time=1.2)

        self.step("neutralise")
        lens = Circle(radius=1.3, color=BLUE_D).move_to([3.2, 0.6, 0])
        cap = Text("inside the flask", font_size=20).next_to(lens, UP, buff=0.15)
        h = VGroup(Circle(radius=0.32, fill_color=RED, fill_opacity=1, stroke_width=0), Text("H⁺", font_size=22)).move_to([2.5, 0.6, 0])
        oh = VGroup(Circle(radius=0.38, fill_color=BLUE_D, fill_opacity=1, stroke_width=0), Text("OH⁻", font_size=22)).move_to([3.9, 0.6, 0])
        self.play(Create(lens), FadeIn(cap), FadeIn(h), FadeIn(oh), run_time=0.8)
        self.play(h.animate.move_to([3.0, 0.6, 0]), oh.animate.move_to([3.4, 0.6, 0]), run_time=1.0)
        water = Text("H₂O", font_size=34).move_to([3.2, 0.6, 0])
        self.play(FadeOut(h), FadeOut(oh), FadeIn(water), run_time=0.7)
        ionic = Text("H⁺ + OH⁻ → H₂O", font_size=26).move_to([3.2, -1.0, 0])
        self.play(Write(ionic), run_time=0.9)
        self.wait(0.5)
        neutral = VGroup(lens, cap, water, ionic)

        self.step("endpoint")
        self.play(FadeOut(neutral), run_time=0.5)
        self.play(liquid.animate.set_fill(PINK, opacity=0.6), FadeOut(colour), run_time=1.5)
        self.play(FadeIn(Text("end point: permanent pale pink", font_size=22, color=PINK).next_to(flask_label, DOWN, buff=0.15, aligned_edge=LEFT)), run_time=0.8)
        self.wait(0.8)

        self.step("result")
        self.play(Write(Text("volume used = final reading − first reading", font_size=22).move_to([2.6, 1.6, 0])), run_time=1.5)
        self.play(Write(Text("HCl + NaOH → NaCl + H₂O", font_size=32).move_to([2.6, 0.6, 0])), run_time=1.5)
        self.wait(1.5)
